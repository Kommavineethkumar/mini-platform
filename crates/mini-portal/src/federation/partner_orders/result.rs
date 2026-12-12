use super::{
    check_current_local_access, check_received, coded, for_recipient, no_store, not_available,
    org_for, origin_unreachable, outgoing, peer_call, request_id, valid_digest, Address, ApiError, Auth,
    Digest, ErrorCode, FedCtx, HeaderMap, Json, JsonIn, MiniError, MiniResult, Path,
    now_ms, FedId, Host, Peer, PortalState, ProposalReceipt, ReceivedIn, ReviewWire, Sha256, State, Tx, User, VerifiedProposal,
};
use crate::federation::share;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub(super) const PREVIEW_PATH: &str = "/orgs/{org}/partner-work-orders/proposals/{request}/result-preview";
pub(super) const REPLACEMENT_PREVIEW_PATH: &str = "/orgs/{org}/partner-work-orders/proposals/{request}/result-replacement-preview";
pub(super) const REPLACEMENT_PATH: &str = "/orgs/{org}/partner-work-orders/proposals/{request}/result-replacement/{previous}";
pub(super) const AUTHOR_REVISION_DECISION_PATH: &str =
    "/orgs/{org}/partner-work-orders/proposals/{request}/result-replacement/{previous}/decision/{result}";
pub(super) const PUBLISH_REPLACEMENT_PATH: &str = "/orgs/{org}/partner-work-orders/proposals/{request}/result-replacement/{previous}/publish";
pub(super) const ATTACH_PATH: &str = "/orgs/{org}/partner-work-orders/proposals/{request}/result";
pub(super) const BODY_LIMIT: usize = 1024;
pub const RESULT_STATUS: &str = "/fed/v1/partner-proposal-result-status";
pub const RESULT_VERSIONS: &str = "/fed/v1/partner-proposal-result-versions";
pub(super) const RECEIVED_VERSIONS_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-versions";
pub const RESULT_OPEN: &str = "/fed/v1/partner-proposal-result-open";
pub const RESULT_VERSION_OPEN: &str = "/fed/v1/partner-proposal-result-version-open";
pub(super) const RECEIVED_VERSION_OPEN_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-version-open";
pub const RESULT_ORIGINAL_FEEDBACK: &str = "/fed/v1/partner-proposal-result-original-feedback";
pub(super) const RECEIVED_ORIGINAL_FEEDBACK_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-original-feedback";
pub const RESULT_VERSION_APPROVE: &str = "/fed/v1/partner-proposal-result-version-approve";
pub const RESULT_VERSION_APPROVAL: &str = "/fed/v1/partner-proposal-result-version-approval";
pub(super) const RECEIVED_VERSION_APPROVE_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-version-approve";
pub(super) const RECEIVED_VERSION_APPROVAL_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-version-approval";
pub const RESULT_ACCEPT: &str = "/fed/v1/partner-proposal-result-accept";
pub const RESULT_REQUEST_CHANGES: &str = "/fed/v1/partner-proposal-result-request-changes";
pub const RESULT_CHANGE_STATUS: &str = "/fed/v1/partner-proposal-result-change-status";
pub(super) const RECEIVED_CHANGES_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-request-changes";
pub(super) const RECEIVED_CHANGE_STATUS_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-change-status";
pub(super) const CHANGE_BODY_LIMIT: usize = 4096;
pub const RESULT_DECISION: &str = "/fed/v1/partner-proposal-result-decision";
pub(super) const AUTHOR_DECISION_PATH: &str = "/orgs/{org}/partner-work-orders/proposals/{request}/result-decision";
pub(super) const RECEIVED_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-status";
pub(super) const RECEIVED_ACCEPT_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-accept";
pub(super) const RECEIVED_DECISION_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-decision";
pub(super) const RECEIVED_OPEN_PATH: &str = "/orgs/{org}/partner-work-orders/received/result-open";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct PreviewIn {
    share_id: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgreementKey {
    pub revision: u32,
    pub digest: String,
}

pub struct Attachment {
    pub agreement: AgreementKey,
    pub share_id: String,
    pub result_digest: String,
    pub attached_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Preview {
    state: &'static str,
    request_id: String,
    share_id: String,
    recipient: String,
    title: String,
    kind: String,
    expires_at: i64,
    agreement: AgreementKey,
    result_digest: String,
    #[serde(skip)]
    snapshot_id: String,
    work_started: bool,
}

fn authorized_proposal(tx: &mut dyn Tx, user: &User, org: &str, request: &str) -> MiniResult<ProposalReceipt> {
    let org = org_for(tx, user, org)?;
    request_id(request)?;
    tx.partner_order_proposal(&org, &user.id, request)?
        .ok_or_else(|| MiniError::not_found("Partner proposal receipt"))
}

fn no_agreement() -> MiniError {
    coded(
        MiniError::new(ErrorCode::Conflict, "A current accepted agreement is required to review a result."),
        "partner_result_agreement_required",
        json!({}),
    )
}

pub(super) async fn preview(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
    JsonIn(input): JsonIn<PreviewIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let value = s.store.read(move |tx| {
        let receipt = authorized_proposal(tx, &c.user, &org, &request)?;
        plan(tx, &c.user, &receipt, &input.share_id, &fed)
    }).await?;
    Ok(no_store(json!(value)))
}

fn current_agreement(tx: &mut dyn Tx, receipt: &ProposalReceipt) -> MiniResult<AgreementKey> {
    if tx.partner_proposal_withdrawal(&receipt.message)?.is_some() {
        return Err(no_agreement());
    }
    let (agreed, _) = tx.partner_proposal_acceptance(&receipt.message)?
        .filter(|(digest, _)| valid_digest(digest))
        .ok_or_else(no_agreement)?;
    let revision = match tx.partner_proposal_counter(&receipt.message)? {
        None => 1,
        Some(row) if row.digest == agreed && tx.partner_counter_decision(&receipt.message)?
            .is_some_and(|decision| decision.digest == agreed && decision.choice == "accept") => 2,
        Some(_) => return Err(no_agreement()),
    };
    Ok(AgreementKey { revision, digest: agreed })
}

fn plan(
    tx: &mut dyn Tx,
    user: &User,
    receipt: &ProposalReceipt,
    share_id: &str,
    fed: &FedCtx,
) -> MiniResult<Preview> {
    let org = &receipt.org;
    let request = &receipt.request;
    let agreement = current_agreement(tx, receipt)?;
    let out = outgoing(tx, user, org, request, fed)?;
    if !out.blockers.is_empty() || out.digest != receipt.binding {
        return Err(coded(
            MiniError::forbidden("Current partner policy does not allow reviewing a result for this agreement."),
            "partner_result_blocked", json!({}),
        ));
    }
    let (shared, snapshot) = share::result_candidate(tx, user, org, share_id, &out.recipient)?;
    // The opaque value identifies this agreement and the exact existing snapshot bytes, without
    // returning those bytes, the snapshot's access token, a portable reference, or project details.
    let content_digest = hex::encode(Sha256::digest(snapshot.content.as_bytes()));
    let binding = (
        "mini.partner-work-order.result-preview.v1",
        org, &user.id, request, &receipt.message, &receipt.binding,
        agreement.revision, &agreement.digest, &shared.id, &shared.recipient, &snapshot.id, &snapshot.title,
        &snapshot.kind, snapshot.expires_at, content_digest,
    );
    let bytes = serde_json::to_vec(&binding).map_err(|e| MiniError::internal(e.to_string()))?;
    Ok(Preview {
        state: "resultPreviewOnly", request_id: request.clone(), share_id: shared.id,
        recipient: shared.recipient, title: snapshot.title, kind: snapshot.kind,
        expires_at: snapshot.expires_at, agreement,
        result_digest: hex::encode(Sha256::digest(bytes)), snapshot_id: snapshot.id, work_started: false,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ReplacementPreviewIn {
    previous_result_digest: String,
    share_id: String,
}

fn replacement_changed() -> MiniError {
    coded(MiniError::new(ErrorCode::Conflict, "Review the exact previous result before preparing a replacement."),
        "partner_result_replacement_changed", json!({}))
}

fn changes_required() -> MiniError {
    coded(MiniError::new(ErrorCode::Conflict, "The previous result needs a recorded request for changes."),
        "partner_result_replacement_requires_changes", json!({}))
}

pub(super) async fn preview_replacement(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
    JsonIn(input): JsonIn<ReplacementPreviewIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let value = s.store.read(move |tx| {
        let receipt = authorized_proposal(tx, &c.user, &org, &request)?;
        let p = replacement_plan(tx, &c.user, &receipt, &input.previous_result_digest, &input.share_id, &fed)?;
        Ok(json!({
            "state": "resultReplacementPreviewOnly", "requestId": request, "agreement": p.previous.agreement,
            "previousResultDigest": p.previous.result_digest, "changesRequestedAt": p.requested_at,
            "reviewDigest": p.review_digest, "candidate": p.candidate, "workStarted": false,
        }))
    }).await?;
    Ok(no_store(value))
}

struct ReplacementPlan {
    previous: Attachment,
    candidate: Preview,
    requested_at: i64,
    review_digest: String,
}

fn previous_attachment(tx: &mut dyn Tx, receipt: &ProposalReceipt, digest: &str) -> MiniResult<Attachment> {
    tx.partner_proposal_result(&receipt.message)?
        .filter(|row| valid_digest(digest) && row.result_digest == digest)
        .ok_or_else(replacement_changed)
}

fn replacement_plan(
    tx: &mut dyn Tx, user: &User, receipt: &ProposalReceipt, digest: &str, share_id: &str, fed: &FedCtx,
) -> MiniResult<ReplacementPlan> {
    let previous = previous_attachment(tx, receipt, digest)?;
    if accepted_result(tx, &receipt.message)?.is_some() {
        return Err(changes_required());
    }
    let (feedback_digest, note, requested_at) = tx.partner_result_change_request(&receipt.message)?
        .filter(|(digest, _, _)| digest == &previous.result_digest).ok_or_else(changes_required)?;
    let candidate = plan(tx, user, receipt, share_id, fed)?;
    if candidate.agreement.revision != previous.agreement.revision || candidate.agreement.digest != previous.agreement.digest {
        return Err(replacement_changed());
    }
    // A revoked share still identifies its old snapshot, but a new share of that same snapshot is not a revision.
    let original = tx.fed_share_by_id(&previous.share_id)?
        .filter(|share| share.org_id == receipt.org && share.created_by == user.id && share.recipient == candidate.recipient)
        .ok_or_else(replacement_changed)?;
    if original.snapshot_id == candidate.snapshot_id {
        return Err(coded(MiniError::new(ErrorCode::Conflict, "Choose a different saved result, not another share of the same result."),
            "partner_result_replacement_same_snapshot", json!({})));
    }
    let binding = (
        "mini.partner-work-order.result-replacement-preview.v1", &receipt.org, &user.id, &receipt.request, &receipt.message,
        &previous.agreement, &previous.result_digest, previous.attached_at, feedback_digest, requested_at,
        hex::encode(Sha256::digest(note.as_bytes())), &candidate.result_digest,
    );
    let bytes = serde_json::to_vec(&binding).map_err(|e| MiniError::internal(e.to_string()))?;
    Ok(ReplacementPlan { previous, candidate, requested_at, review_digest: hex::encode(Sha256::digest(bytes)) })
}

pub struct Replacement {
    pub share_id: String,
    pub result_digest: String,
    pub review_digest: String,
    pub saved_at: i64,
    pub published_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SaveReplacementIn {
    share_id: String,
    review_digest: String,
}

fn available_replacement(
    tx: &mut dyn Tx, user: &User, receipt: &ProposalReceipt, previous: &Attachment, row: &Replacement, fed: &FedCtx,
) -> MiniResult<Option<Preview>> {
    match replacement_plan(tx, user, receipt, &previous.result_digest, &row.share_id, fed) {
        Ok(p) if p.review_digest == row.review_digest && p.candidate.result_digest == row.result_digest => Ok(Some(p.candidate)),
        Ok(_) => Ok(None),
        Err(e) if matches!(e.code, ErrorCode::NotFound | ErrorCode::Forbidden | ErrorCode::Conflict | ErrorCode::InvalidInput) => Ok(None),
        Err(e) => Err(e),
    }
}

fn replacement_receipt(
    tx: &mut dyn Tx, user: &User, receipt: &ProposalReceipt, previous: &Attachment, row: &Replacement, fed: &FedCtx,
) -> MiniResult<Value> {
    let available = available_replacement(tx, user, receipt, previous, row, fed)?.is_some();
    // This is the author's original save receipt, even if a separate action later published the revision.
    Ok(json!({
        "state": "privateReplacement", "agreement": previous.agreement, "previousResultDigest": previous.result_digest,
        "shareId": row.share_id, "resultDigest": row.result_digest, "reviewDigest": row.review_digest,
        "savedAt": row.saved_at, "available": available, "publishedAt": row.published_at, "workStarted": false,
    }))
}

pub(super) async fn read_replacement(
    State(s): State<PortalState>, Auth(c): Auth,
    Path((org, request, previous)): Path<(String, String, String)>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let value = s.store.read(move |tx| {
        let receipt = authorized_proposal(tx, &c.user, &org, &request)?;
        let binding = previous_attachment(tx, &receipt, &previous)?;
        let saved = tx.partner_result_replacement(&receipt.message, &previous)?
            .map(|row| replacement_receipt(tx, &c.user, &receipt, &binding, &row, &fed)).transpose()?;
        Ok(json!({"requestId": request, "previousResultDigest": previous, "replacement": saved}))
    }).await?;
    Ok(no_store(value))
}

pub(super) async fn save_replacement(
    State(s): State<PortalState>, Auth(c): Auth,
    Path((org, request, previous)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<SaveReplacementIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !valid_digest(&input.review_digest) {
        return Err(MiniError::invalid("Preview the exact replacement before saving it.").into());
    }
    let fed = s.federation().ctx();
    let value = s.store.write(move |tx| {
        let receipt = authorized_proposal(tx, &c.user, &org, &request)?;
        let binding = previous_attachment(tx, &receipt, &previous)?;
        let row = if let Some(row) = tx.partner_result_replacement(&receipt.message, &previous)? {
            if row.share_id != input.share_id || row.review_digest != input.review_digest {
                return Err(coded(MiniError::new(ErrorCode::Conflict, "A different replacement is already saved for this result."),
                    "partner_result_replacement_already_saved", json!({})));
            }
            row
        } else {
            let p = replacement_plan(tx, &c.user, &receipt, &previous, &input.share_id, &fed)?;
            if p.review_digest != input.review_digest { return Err(replacement_changed()); }
            let row = Replacement {
                share_id: p.candidate.share_id, result_digest: p.candidate.result_digest,
                review_digest: p.review_digest, saved_at: now_ms(), published_at: None,
            };
            tx.insert_partner_result_replacement(&receipt.message, &previous, &row)?;
            row
        };
        let saved = replacement_receipt(tx, &c.user, &receipt, &binding, &row, &fed)?;
        Ok(json!({"requestId": request, "previousResultDigest": previous, "replacement": saved}))
    }).await?;
    Ok(no_store(value))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct PublishReplacementIn {
    review_digest: String,
}

fn staged_for_publication(tx: &mut dyn Tx, receipt: &ProposalReceipt, previous: &str, review_digest: &str) -> MiniResult<Replacement> {
    tx.partner_result_replacement(&receipt.message, previous)?
        .filter(|row| row.review_digest == review_digest)
        .ok_or_else(replacement_changed)
}

fn publish_candidate(
    tx: &mut dyn Tx, user: &User, receipt: &ProposalReceipt, previous: &str, row: &Replacement, fed: &FedCtx,
) -> MiniResult<Host> {
    let p = replacement_plan(tx, user, receipt, previous, &row.share_id, fed)?;
    if p.review_digest != row.review_digest || p.candidate.result_digest != row.result_digest {
        return Err(replacement_changed());
    }
    let Some(Address::User { host: Some(host), .. }) = Address::parse(&p.candidate.recipient) else { return Err(replacement_changed()); };
    Ok(host)
}

pub(super) async fn publish_replacement(
    State(s): State<PortalState>, Auth(c): Auth,
    Path((org, request, previous)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<PublishReplacementIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !valid_digest(&input.review_digest) { return Err(replacement_changed().into()); }
    let fed = s.federation().ctx();
    let (a, o, r, d, reviewed, rules) = (c.user.clone(), org.clone(), request.clone(), previous.clone(), input.review_digest.clone(), fed.clone());
    let peer = s.store.read(move |tx| {
        let receipt = authorized_proposal(tx, &a, &o, &r)?;
        previous_attachment(tx, &receipt, &d)?;
        let row = staged_for_publication(tx, &receipt, &d, &reviewed)?;
        if row.published_at.is_some() { return Ok(None); }
        publish_candidate(tx, &a, &receipt, &d, &row, &rules).map(Some)
    }).await?;
    if let Some(host) = peer.clone() {
        let state = s.clone();
        let supported = tokio::task::spawn_blocking(move || state.federation().supports_partner_result_versions(&host))
            .await.map_err(|_| ApiError(origin_unreachable()))?;
        if !supported {
            return Err(coded(MiniError::new(ErrorCode::Conflict, "The partner Portal could not confirm it supports revised results."),
                "partner_result_versions_not_ready", json!({})).into());
        }
    }

    let value = s.store.write(move |tx| {
        let receipt = authorized_proposal(tx, &c.user, &org, &request)?;
        let binding = previous_attachment(tx, &receipt, &previous)?;
        let mut row = staged_for_publication(tx, &receipt, &previous, &input.review_digest)?;
        if row.published_at.is_none() {
            let current = publish_candidate(tx, &c.user, &receipt, &previous, &row, &fed)?;
            if peer.as_ref() != Some(&current) { return Err(replacement_changed()); }
            let at = now_ms();
            tx.publish_partner_result_replacement(&receipt.message, &previous, at)?;
            row.published_at = Some(at);
        }
        let saved = replacement_receipt(tx, &c.user, &receipt, &binding, &row, &fed)?;
        Ok(json!({"requestId": request, "previousResultDigest": previous, "replacement": saved}))
    }).await?;
    Ok(no_store(value))
}

fn published_replacement(tx: &mut dyn Tx, message: &str, previous: &str) -> MiniResult<Option<Replacement>> {
    Ok(tx.partner_result_replacement(message, previous)?.filter(|row| row.published_at.is_some()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct AttachIn {
    share_id: String,
    result_digest: String,
}

fn available_preview(
    tx: &mut dyn Tx,
    user: &User,
    receipt: &ProposalReceipt,
    row: &Attachment,
    fed: &FedCtx,
) -> MiniResult<Option<Preview>> {
    match plan(tx, user, receipt, &row.share_id, fed) {
        Ok(v) if v.result_digest == row.result_digest => Ok(Some(v)),
        Ok(_) => Ok(None),
        Err(e) if matches!(e.code, ErrorCode::NotFound | ErrorCode::Forbidden | ErrorCode::Conflict | ErrorCode::InvalidInput) => Ok(None),
        Err(e) => Err(e),
    }
}

fn attachment_json(request: &str, row: &Attachment, candidate: Option<&Preview>, accepted: bool) -> Value {
    json!({
        "requestId": request,
        "result": {
            "agreement": row.agreement, "shareId": row.share_id, "resultDigest": row.result_digest,
            "attachedAt": row.attached_at, "available": candidate.is_some(), "accepted": accepted, "workStarted": false,
            "artifact": candidate.map(|v| json!({"title": v.title, "kind": v.kind, "recipient": v.recipient, "expiresAt": v.expires_at})),
        }
    })
}

pub(super) async fn read(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let value = s.store.read(move |tx| {
        let receipt = authorized_proposal(tx, &c.user, &org, &request)?;
        let Some(row) = tx.partner_proposal_result(&receipt.message)? else {
            return Ok(json!({"requestId": request, "result": null}));
        };
        let candidate = available_preview(tx, &c.user, &receipt, &row, &fed)?;
        Ok(attachment_json(&request, &row, candidate.as_ref(), accepted_result(tx, &receipt.message)?.is_some()))
    }).await?;
    Ok(no_store(value))
}

pub(super) async fn attach(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
    JsonIn(input): JsonIn<AttachIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !valid_digest(&input.result_digest) {
        return Err(MiniError::invalid("Review the exact partner result before attaching it.").into());
    }
    let fed = s.federation().ctx();
    let value = s.store.write(move |tx| {
        let receipt = authorized_proposal(tx, &c.user, &org, &request)?;
        if let Some(row) = tx.partner_proposal_result(&receipt.message)? {
            if row.share_id != input.share_id || row.result_digest != input.result_digest {
                return Err(coded(MiniError::new(ErrorCode::Conflict, "This agreement already has a different result attached."),
                    "partner_result_already_attached", json!({})));
            }
            let candidate = available_preview(tx, &c.user, &receipt, &row, &fed)?;
            return Ok(attachment_json(&request, &row, candidate.as_ref(), accepted_result(tx, &receipt.message)?.is_some()));
        }
        let exact = plan(tx, &c.user, &receipt, &input.share_id, &fed)?;
        if exact.result_digest != input.result_digest {
            return Err(coded(MiniError::new(ErrorCode::Conflict, "Review the exact current result before attaching it."),
                "partner_result_review_changed", json!({})));
        }
        let row = Attachment {
            agreement: AgreementKey { revision: exact.agreement.revision, digest: exact.agreement.digest.clone() },
            share_id: input.share_id, result_digest: input.result_digest, attached_at: now_ms(),
        };
        tx.insert_partner_proposal_result(&receipt.message, &row)?;
        Ok(attachment_json(&request, &row, Some(&exact), false))
    }).await?;
    Ok(no_store(value))
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ArtifactSummary {
    title: String,
    kind: String,
    expires_at: i64,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
enum PartnerResult {
    NotAttached,
    Unavailable,
    Available {
        agreement: AgreementKey,
        result_digest: String,
        attached_at: i64,
        artifact: ArtifactSummary,
        read_only: bool,
        accepted: bool,
        work_started: bool,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ResultAnswer {
    message: FedId,
    recipient: Address,
    result: PartnerResult,
}

pub(super) fn for_partner(
    tx: &mut dyn Tx, origin: &Host, signer: &Host, input: ReviewWire, fed: &FedCtx,
) -> MiniResult<Value> {
    let wire = ReviewWire { message: input.message.clone(), recipient: input.recipient.clone() };
    // This authenticated lookup binds the exact original message, originating org, named recipient
    // and signing Portal before we inspect whether a result even exists.
    for_recipient(tx, origin, signer, wire, fed)?;
    let result = match tx.partner_proposal_result(&input.message.id)? {
        None => PartnerResult::NotAttached,
        Some(row) => {
            if published_replacement(tx, &input.message.id, &row.result_digest)?.is_some() {
                return Ok(json!(ResultAnswer { message: input.message, recipient: input.recipient, result: PartnerResult::Unavailable }));
            }
            let receipt = tx.partner_order_proposal_by_message(&input.message.id)?.ok_or_else(not_available)?;
            let author = tx.user_by_id(&receipt.author)?.ok_or_else(not_available)?;
            match available_preview(tx, &author, &receipt, &row, fed)? {
                None => PartnerResult::Unavailable,
                Some(v) => PartnerResult::Available {
                    agreement: row.agreement, result_digest: row.result_digest, attached_at: row.attached_at,
                    artifact: ArtifactSummary { title: v.title, kind: v.kind, expires_at: v.expires_at },
                    read_only: true, accepted: accepted_result(tx, &input.message.id)?.is_some(), work_started: false,
                },
            }
        }
    };
    Ok(json!(ResultAnswer { message: input.message, recipient: input.recipient, result }))
}

fn from_origin(state: &PortalState, checked: &VerifiedProposal) -> MiniResult<PartnerResult> {
    let Peer::Remote(origin) = &checked.message.portal else { return Err(not_available()); };
    let wire = ReviewWire { message: checked.message.clone(), recipient: checked.recipient.clone() };
    let answer: ResultAnswer = peer_call(state, origin, RESULT_STATUS, &wire)?;
    if answer.message != wire.message || answer.recipient != wire.recipient {
        return Err(not_available());
    }
    if let PartnerResult::Available { agreement, result_digest, attached_at, artifact, read_only, work_started, .. } = &answer.result {
        let valid_revision = match agreement.revision {
            1 => checked.accepted && agreement.digest == checked.review_digest,
            2 => !checked.accepted && agreement.digest != checked.review_digest,
            _ => false,
        };
        if checked.withdrawn_at.is_some() || !valid_revision || !valid_digest(&agreement.digest) ||
            !valid_digest(result_digest) || *attached_at <= 0 || !read_only || *work_started ||
            artifact.expires_at <= now_ms() || artifact.title.trim().is_empty() || artifact.title.trim() != artifact.title ||
            artifact.title.chars().count() > 200 || artifact.title.chars().any(char::is_control) ||
            !matches!(artifact.kind.as_str(), "conversation" | "run" | "note" | "report")
        {
            return Err(not_available());
        }
    }
    Ok(answer.result)
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum ResultReviewState { AwaitingReview, ChangesRequested, Approved }

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ResultVersion {
    version: u32,
    agreement: AgreementKey,
    result_digest: String,
    attached_at: i64,
    review_state: ResultReviewState,
    available: bool,
    artifact: Option<ArtifactSummary>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct VersionsWireReply {
    message: FedId,
    recipient: Address,
    protocol_version: u32,
    // Keep explicit null distinct from a missing field or another protocol's reply.
    current: Value,
}

pub(super) fn result_versions_unverified() -> MiniError {
    coded(MiniError::not_found("The sending Portal could not verify the current result version."),
        "partner_result_versions_unverified", json!({}))
}

pub(super) fn versions_for_partner(
    tx: &mut dyn Tx, origin: &Host, signer: &Host, input: ReviewWire, fed: &FedCtx,
) -> MiniResult<Value> {
    for_recipient(tx, origin, signer, ReviewWire { message: input.message.clone(), recipient: input.recipient.clone() }, fed)?;
    // Only a published replacement can change the current version. A private save cannot.
    let current = if let Some(row) = tx.partner_proposal_result(&input.message.id)? {
        let receipt = tx.partner_order_proposal_by_message(&input.message.id)?.ok_or_else(not_available)?;
        let author = tx.user_by_id(&receipt.author)?.ok_or_else(not_available)?;
        if let Some(next) = published_replacement(tx, &input.message.id, &row.result_digest)? {
            let candidate = available_replacement(tx, &author, &receipt, &row, &next, fed)?;
            let approved = revision_approval(tx, &input.message.id, &input.recipient, &row, &next)?.is_some();
            let review_state = if approved { ResultReviewState::Approved } else { ResultReviewState::AwaitingReview };
            let current = json!(ResultVersion { version: 2, agreement: row.agreement, result_digest: next.result_digest,
                attached_at: next.published_at.ok_or_else(replacement_changed)?, review_state,
                available: candidate.is_some(), artifact: candidate.map(|v| ArtifactSummary {
                    title: v.title, kind: v.kind, expires_at: v.expires_at,
                }) });
            return Ok(json!(VersionsWireReply { message: input.message, recipient: input.recipient, protocol_version: 2, current }));
        }
        let candidate = available_preview(tx, &author, &receipt, &row, fed)?;
        let review_state = if accepted_result(tx, &input.message.id)?.is_some() { ResultReviewState::Approved }
            else if change_request(tx, &input.message.id)?.is_some() { ResultReviewState::ChangesRequested }
            else { ResultReviewState::AwaitingReview };
        json!(ResultVersion { version: 1, agreement: row.agreement, result_digest: row.result_digest, attached_at: row.attached_at,
            review_state, available: candidate.is_some(), artifact: candidate.map(|v| ArtifactSummary {
                title: v.title, kind: v.kind, expires_at: v.expires_at,
            }) })
    } else { Value::Null };
    Ok(json!(VersionsWireReply { message: input.message, recipient: input.recipient, protocol_version: 2, current }))
}

fn fetch_versions(state: &PortalState, proposal: &VerifiedProposal) -> MiniResult<(u32, Option<ResultVersion>)> {
    let Peer::Remote(origin) = &proposal.message.portal else { return Err(not_available()); };
    let wire = ReviewWire { message: proposal.message.clone(), recipient: proposal.recipient.clone() };
    let reply: VersionsWireReply = peer_call(state, origin, RESULT_VERSIONS, &wire)?;
    if reply.message != wire.message || reply.recipient != wire.recipient || !matches!(reply.protocol_version, 1 | 2) {
        return Err(result_versions_unverified());
    }
    let current: Option<ResultVersion> = serde_json::from_value(reply.current).map_err(|_| result_versions_unverified())?;
    if let Some(v) = &current {
        let agreement_matches = match v.agreement.revision {
            1 => proposal.accepted && v.agreement.digest == proposal.review_digest,
            2 => !proposal.accepted && v.agreement.digest != proposal.review_digest,
            _ => false,
        };
        if v.version == 0 || v.version > reply.protocol_version || !agreement_matches || proposal.withdrawn_at.is_some() ||
            !valid_digest(&v.agreement.digest) || !valid_digest(&v.result_digest) || v.attached_at <= 0 ||
            v.available != v.artifact.is_some() || v.artifact.as_ref().is_some_and(|a|
                a.expires_at <= now_ms() || a.title.trim().is_empty() || a.title.trim() != a.title ||
                a.title.chars().count() > 200 || a.title.chars().any(char::is_control) ||
                !matches!(a.kind.as_str(), "conversation" | "run" | "note" | "report"))
        {
            return Err(result_versions_unverified());
        }
    }
    Ok((reply.protocol_version, current))
}

pub(super) async fn received_versions(
    State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>,
    JsonIn(input): JsonIn<ReceivedIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let checked = check_received(&s, &c.user, &org, input).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let (protocol, current) = tokio::task::spawn_blocking(move || fetch_versions(&state, &proposal))
        .await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(json!({"messageId": checked.input.message_id, "protocolVersion": protocol, "current": current})))
}

pub(super) async fn received(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(input): JsonIn<ReceivedIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let checked = check_received(&s, &c.user, &org, input).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let result = tokio::task::spawn_blocking(move || from_origin(&state, &proposal))
        .await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(json!({"messageId": checked.input.message_id, "result": result})))
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct OpenWire {
    message: FedId,
    recipient: Address,
    result_digest: String,
}

pub(super) fn result_unavailable() -> MiniError {
    coded(MiniError::forbidden("The attached result is no longer available."),
        "partner_result_unavailable", json!({}))
}

pub(super) fn open_partner(
    tx: &mut dyn Tx, origin: &Host, signer: &Host, input: OpenWire, fed: &FedCtx, now: i64,
) -> MiniResult<Value> {
    let wire = ReviewWire { message: input.message.clone(), recipient: input.recipient.clone() };
    for_recipient(tx, origin, signer, wire, fed)?;
    let row = tx.partner_proposal_result(&input.message.id)?.ok_or_else(not_available)?;
    if published_replacement(tx, &input.message.id, &row.result_digest)?.is_some() {
        return Err(result_unavailable());
    }
    if !valid_digest(&input.result_digest) || row.result_digest != input.result_digest {
        return Err(result_open_changed());
    }
    let receipt = tx.partner_order_proposal_by_message(&input.message.id)?.ok_or_else(not_available)?;
    let author = tx.user_by_id(&receipt.author)?.ok_or_else(not_available)?;
    let candidate = available_preview(tx, &author, &receipt, &row, fed)?.ok_or_else(result_unavailable)?;
    let artifact = open_exact_artifact(tx, signer, &input.recipient, &candidate, now)?;
    Ok(json!({
        "message": input.message, "recipient": input.recipient, "agreement": row.agreement,
        "resultDigest": row.result_digest, "readOnly": true, "resultAccepted": accepted_result(tx, &input.message.id)?.is_some(), "workStarted": false,
        "artifact": artifact,
    }))
}

pub(super) fn result_open_changed() -> MiniError {
    coded(MiniError::new(ErrorCode::Conflict, "Review the exact attached result before opening it."),
        "partner_result_open_changed", json!({}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ReceivedOpenIn {
    conversation_id: String,
    message_id: String,
    result_digest: String,
}

fn open_exact_artifact(
    tx: &mut dyn Tx, signer: &Host, recipient: &Address, candidate: &Preview, now: i64,
) -> MiniResult<OpenArtifact> {
    // Match the saved snapshot in the same transaction as the P40 open and audit.
    let (share_row, snapshot) = share::authorize_open(tx, signer, &candidate.share_id, &recipient.to_string(), now)
        .map_err(|e| if matches!(e.code, ErrorCode::NotFound | ErrorCode::Forbidden) { result_unavailable() } else { e })?;
    if snapshot.id != candidate.snapshot_id || snapshot.content.len() > share::MAX_SHARE_BYTES {
        return Err(result_unavailable());
    }
    share::record_open(tx, &share_row, &snapshot, now)?;
    Ok(OpenArtifact { title: snapshot.title, kind: snapshot.kind, content: snapshot.content, expires_at: snapshot.expires_at })
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct VersionOpenWire {
    message: FedId,
    recipient: Address,
    version: u32,
    result_digest: String,
}

pub(super) fn open_version_for_partner(
    tx: &mut dyn Tx, origin: &Host, signer: &Host, input: VersionOpenWire, fed: &FedCtx, now: i64,
) -> MiniResult<Value> {
    if !valid_digest(&input.result_digest) || !matches!(input.version, 1 | 2) { return Err(result_open_changed()); }
    if input.version == 1 {
        let mut opened = open_partner(tx, origin, signer, OpenWire {
            message: input.message, recipient: input.recipient, result_digest: input.result_digest,
        }, fed, now)?;
        opened["version"] = json!(1);
        return Ok(opened);
    }
    for_recipient(tx, origin, signer, ReviewWire { message: input.message.clone(), recipient: input.recipient.clone() }, fed)?;
    let row = tx.partner_proposal_result(&input.message.id)?.ok_or_else(not_available)?;
    let next = published_replacement(tx, &input.message.id, &row.result_digest)?.ok_or_else(result_open_changed)?;
    if next.result_digest != input.result_digest { return Err(result_open_changed()); }
    let receipt = tx.partner_order_proposal_by_message(&input.message.id)?.ok_or_else(not_available)?;
    let author = tx.user_by_id(&receipt.author)?.ok_or_else(not_available)?;
    let candidate = available_replacement(tx, &author, &receipt, &row, &next, fed)?.ok_or_else(result_unavailable)?;
    let approved = revision_approval(tx, &input.message.id, &input.recipient, &row, &next)?.is_some();
    let artifact = open_exact_artifact(tx, signer, &input.recipient, &candidate, now)?;
    Ok(json!({
        "message": input.message, "recipient": input.recipient, "version": 2, "agreement": row.agreement,
        "resultDigest": next.result_digest, "readOnly": true, "resultAccepted": approved, "workStarted": false,
        "artifact": artifact,
    }))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OpenArtifact {
    title: String,
    kind: String,
    content: String,
    expires_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OpenAnswer {
    version: Option<u32>,
    message: FedId,
    recipient: Address,
    agreement: AgreementKey,
    result_digest: String,
    read_only: bool,
    result_accepted: bool,
    work_started: bool,
    artifact: OpenArtifact,
}

fn open_at_origin(
    state: &PortalState, checked: &VerifiedProposal, expected: PartnerResult, digest: String,
) -> MiniResult<OpenAnswer> {
    let PartnerResult::Available { agreement, result_digest, artifact, .. } = expected else {
        return Err(result_unavailable());
    };
    if result_digest != digest {
        return Err(result_open_changed());
    }
    let Peer::Remote(origin) = &checked.message.portal else { return Err(not_available()); };
    let wire = OpenWire { message: checked.message.clone(), recipient: checked.recipient.clone(), result_digest };
    let answer: OpenAnswer = peer_call(state, origin, RESULT_OPEN, &wire)?;
    if answer.version.is_some() || answer.message != wire.message || answer.recipient != wire.recipient || answer.result_digest != wire.result_digest ||
        answer.agreement.revision != agreement.revision || answer.agreement.digest != agreement.digest ||
        !answer.read_only || answer.work_started ||
        answer.artifact.title != artifact.title || answer.artifact.kind != artifact.kind ||
        answer.artifact.expires_at != artifact.expires_at || answer.artifact.expires_at <= now_ms() ||
        answer.artifact.content.len() > share::MAX_SHARE_BYTES
    {
        return Err(not_available());
    }
    Ok(answer)
}

pub(super) async fn received_open(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(input): JsonIn<ReceivedOpenIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !valid_digest(&input.result_digest) {
        return Err(result_open_changed().into());
    }
    let checked = check_received(&s, &c.user, &org, ReceivedIn {
        conversation_id: input.conversation_id, message_id: input.message_id,
    }).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let expected = tokio::task::spawn_blocking(move || from_origin(&state, &proposal))
        .await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let opened = tokio::task::spawn_blocking(move || open_at_origin(&state, &proposal, expected, input.result_digest))
        .await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(json!({
        "messageId": checked.input.message_id, "agreement": opened.agreement,
        "resultDigest": opened.result_digest, "artifact": opened.artifact,
        "readOnly": true, "resultAccepted": opened.result_accepted, "workStarted": false,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ReceivedVersionOpenIn {
    conversation_id: String,
    message_id: String,
    version: u32,
    result_digest: String,
}

fn open_version_at_origin(state: &PortalState, proposal: &VerifiedProposal, expected: ResultVersion) -> MiniResult<OpenAnswer> {
    let Some(artifact) = expected.artifact else { return Err(result_unavailable()); };
    let Peer::Remote(origin) = &proposal.message.portal else { return Err(not_available()); };
    let wire = VersionOpenWire { message: proposal.message.clone(), recipient: proposal.recipient.clone(),
        version: expected.version, result_digest: expected.result_digest };
    let answer: OpenAnswer = peer_call(state, origin, RESULT_VERSION_OPEN, &wire)?;
    if answer.version != Some(wire.version) || answer.message != wire.message || answer.recipient != wire.recipient ||
        answer.result_digest != wire.result_digest || answer.agreement.revision != expected.agreement.revision ||
        answer.agreement.digest != expected.agreement.digest || !answer.read_only || answer.work_started ||
        answer.result_accepted != matches!(expected.review_state, ResultReviewState::Approved) ||
        answer.artifact.title != artifact.title || answer.artifact.kind != artifact.kind ||
        answer.artifact.expires_at != artifact.expires_at || answer.artifact.expires_at <= now_ms() ||
        answer.artifact.content.len() > share::MAX_SHARE_BYTES {
        return Err(result_versions_unverified());
    }
    Ok(answer)
}

pub(super) async fn received_version_open(
    State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>,
    JsonIn(input): JsonIn<ReceivedVersionOpenIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !matches!(input.version, 1 | 2) || !valid_digest(&input.result_digest) { return Err(result_open_changed().into()); }
    let checked = check_received(&s, &c.user, &org, ReceivedIn {
        conversation_id: input.conversation_id, message_id: input.message_id,
    }).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let (_, current) = tokio::task::spawn_blocking(move || fetch_versions(&state, &proposal))
        .await.map_err(|_| ApiError(origin_unreachable()))??;
    let expected = current.filter(|v| v.version == input.version && v.result_digest == input.result_digest).ok_or_else(result_open_changed)?;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let opened = tokio::task::spawn_blocking(move || open_version_at_origin(&state, &proposal, expected))
        .await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(json!({
        "messageId": checked.input.message_id, "version": opened.version, "agreement": opened.agreement,
        "resultDigest": opened.result_digest, "artifact": opened.artifact,
        "readOnly": true, "resultAccepted": opened.result_accepted, "workStarted": false,
    })))
}

pub(super) fn result_revision_changed() -> MiniError {
    coded(MiniError::new(ErrorCode::Conflict, "Review the current revised result before deciding."),
        "partner_result_revision_changed", json!({}))
}

fn revision_approval(tx: &mut dyn Tx, message: &str, recipient: &Address, row: &Attachment, next: &Replacement) -> MiniResult<Option<i64>> {
    let Some((digest, named, at)) = tx.partner_result_revision_approval(message, &row.result_digest)? else { return Ok(None); };
    if digest != next.result_digest || named != recipient.to_string() || next.published_at.is_none_or(|published| at < published) {
        return Err(MiniError::internal("Revised result approval does not match its publication."));
    }
    Ok(Some(at))
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RevisionApprovalAnswer {
    message: FedId,
    recipient: Address,
    version: u32,
    agreement: AgreementKey,
    result_digest: String,
    // Null means no approval. A missing field is not a verified negative.
    approval: Value,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RevisionApproval {
    accepted_at: i64,
    work_started: bool,
}

pub(super) fn version_approval_for_partner(
    tx: &mut dyn Tx, origin: &Host, signer: &Host, input: VersionOpenWire, fed: &FedCtx, approve_at: Option<i64>,
) -> MiniResult<Value> {
    for_recipient(tx, origin, signer, ReviewWire { message: input.message.clone(), recipient: input.recipient.clone() }, fed)?;
    if input.version != 2 || !valid_digest(&input.result_digest) { return Err(result_revision_changed()); }
    let row = tx.partner_proposal_result(&input.message.id)?.ok_or_else(not_available)?;
    let next = published_replacement(tx, &input.message.id, &row.result_digest)?.ok_or_else(result_revision_changed)?;
    if input.result_digest != next.result_digest { return Err(result_revision_changed()); }
    let mut accepted_at = revision_approval(tx, &input.message.id, &input.recipient, &row, &next)?;
    if let (None, Some(now)) = (accepted_at, approve_at) {
        let receipt = tx.partner_order_proposal_by_message(&input.message.id)?.ok_or_else(not_available)?;
        let author = tx.user_by_id(&receipt.author)?.ok_or_else(not_available)?;
        available_replacement(tx, &author, &receipt, &row, &next, fed)?.ok_or_else(result_unavailable)?;
        let at = now.max(next.published_at.ok_or_else(result_revision_changed)?);
        tx.insert_partner_result_revision_approval(&input.message.id, &row.result_digest, &next.result_digest, &input.recipient.to_string(), at)?;
        accepted_at = Some(at);
    }
    Ok(json!(RevisionApprovalAnswer {
        message: input.message, recipient: input.recipient, version: 2, agreement: row.agreement,
        result_digest: next.result_digest,
        approval: json!(accepted_at.map(|accepted_at| RevisionApproval { accepted_at, work_started: false })),
    }))
}

pub(super) async fn received_version_approve(
    State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(input): JsonIn<ReceivedVersionOpenIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    received_revision_decision(s, c.user, org, input, true).await
}

pub(super) async fn received_version_approval(
    State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(input): JsonIn<ReceivedVersionOpenIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    received_revision_decision(s, c.user, org, input, false).await
}

async fn received_revision_decision(
    s: PortalState, user: User, org: String, input: ReceivedVersionOpenIn, approve: bool,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if input.version != 2 || !valid_digest(&input.result_digest) { return Err(result_revision_changed().into()); }
    let checked = check_received(&s, &user, &org, ReceivedIn {
        conversation_id: input.conversation_id, message_id: input.message_id,
    }).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let (_, current) = tokio::task::spawn_blocking(move || fetch_versions(&state, &proposal))
        .await.map_err(|_| ApiError(origin_unreachable()))??;
    let expected = current.filter(|v| v.version == input.version && v.result_digest == input.result_digest).ok_or_else(result_revision_changed)?;
    check_current_local_access(&s, &user, &org, &checked).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let approval = tokio::task::spawn_blocking(move || {
        let Peer::Remote(origin) = &proposal.message.portal else { return Err(not_available()); };
        let wire = VersionOpenWire { message: proposal.message.clone(), recipient: proposal.recipient,
            version: expected.version, result_digest: expected.result_digest };
        let endpoint = if approve { RESULT_VERSION_APPROVE } else { RESULT_VERSION_APPROVAL };
        let answer: RevisionApprovalAnswer = peer_call(&state, origin, endpoint, &wire)?;
        if answer.version != wire.version || answer.message != wire.message || answer.recipient != wire.recipient ||
            answer.result_digest != wire.result_digest || answer.agreement.revision != expected.agreement.revision ||
            answer.agreement.digest != expected.agreement.digest {
            return Err(result_versions_unverified());
        }
        let approval: Option<RevisionApproval> = serde_json::from_value(answer.approval).map_err(|_| result_versions_unverified())?;
        if (approve && approval.is_none()) || approval.as_ref().is_some_and(|receipt|
            receipt.accepted_at < expected.attached_at || receipt.work_started) {
            return Err(result_versions_unverified());
        }
        Ok(json!({"version": answer.version, "agreement": answer.agreement, "resultDigest": answer.result_digest,
            "approval": approval}))
    }).await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &user, &org, &checked).await?;
    let mut reply = approval;
    reply["messageId"] = json!(checked.input.message_id);
    Ok(no_store(reply))
}

fn accepted_result(tx: &mut dyn Tx, message: &str) -> MiniResult<Option<Value>> {
    let Some((digest, at)) = tx.partner_result_acceptance(message)? else { return Ok(None); };
    let row = tx.partner_proposal_result(message)?.ok_or_else(not_available)?;
    if row.result_digest != digest {
        return Err(MiniError::internal("Result acceptance does not match its attachment."));
    }
    Ok(Some(json!({
        "agreement": row.agreement, "resultDigest": digest, "acceptedAt": at,
        "accepted": true, "workStarted": false,
    })))
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ChangeRequestWire {
    message: FedId,
    recipient: Address,
    result_digest: String,
    note: String,
}

fn valid_change_note(note: &str) -> bool {
    !note.is_empty() && note.trim() == note && note.chars().count() <= 500 &&
        !note.chars().any(|ch| ch.is_control() && ch != '\n')
}

pub(super) fn result_change_unverified() -> MiniError {
    coded(MiniError::not_found("The sending Portal could not verify a change request for this result."),
        "partner_result_change_status_unverified", json!({}))
}

pub(super) fn result_change_conflict() -> MiniError {
    coded(MiniError::new(ErrorCode::Conflict, "Portal did not record this change request. Check the current result decision."),
        "partner_result_change_conflict", json!({}))
}

fn result_already_decided() -> MiniError {
    coded(MiniError::new(ErrorCode::Conflict, "A different decision is already recorded for this result."),
        "partner_result_already_decided", json!({}))
}

fn change_request(tx: &mut dyn Tx, message: &str) -> MiniResult<Option<Value>> {
    let Some((digest, note, at)) = tx.partner_result_change_request(message)? else { return Ok(None); };
    let row = tx.partner_proposal_result(message)?.ok_or_else(not_available)?;
    if row.result_digest != digest {
        return Err(MiniError::internal("Result change request does not match its attachment."));
    }
    Ok(Some(json!({"agreement": row.agreement, "resultDigest": digest, "note": note, "requestedAt": at, "workStarted": false})))
}

pub(super) fn request_changes_partner(
    tx: &mut dyn Tx, origin: &Host, signer: &Host, input: ChangeRequestWire, fed: &FedCtx, now: i64,
) -> MiniResult<Value> {
    let wire = ReviewWire { message: input.message.clone(), recipient: input.recipient.clone() };
    for_recipient(tx, origin, signer, wire, fed)?;
    let row = tx.partner_proposal_result(&input.message.id)?.ok_or_else(not_available)?;
    if !valid_digest(&input.result_digest) || row.result_digest != input.result_digest {
        return Err(coded(MiniError::new(ErrorCode::Conflict, "Review the exact attachment before requesting changes."),
            "partner_result_change_request_changed", json!({})));
    }
    if !valid_change_note(&input.note) {
        return Err(MiniError::invalid("Write a plain-text change request of 1–500 characters."));
    }
    if accepted_result(tx, &input.message.id)?.is_some() {
        return Err(result_already_decided());
    }
    let decision = if let Some(saved) = change_request(tx, &input.message.id)? {
        if saved["note"].as_str() != Some(input.note.as_str()) { return Err(result_already_decided()); }
        saved
    } else {
        let receipt = tx.partner_order_proposal_by_message(&input.message.id)?.ok_or_else(not_available)?;
        let author = tx.user_by_id(&receipt.author)?.ok_or_else(not_available)?;
        available_preview(tx, &author, &receipt, &row, fed)?.ok_or_else(result_unavailable)?;
        tx.insert_partner_result_change_request(&input.message.id, &row.result_digest, &input.note, now)?;
        json!({"agreement": row.agreement, "resultDigest": row.result_digest, "note": input.note, "requestedAt": now, "workStarted": false})
    };
    Ok(json!({"message": input.message, "recipient": input.recipient, "changeRequest": decision}))
}

pub(super) fn read_changes_partner(
    tx: &mut dyn Tx, origin: &Host, signer: &Host, input: OpenWire, fed: &FedCtx,
) -> MiniResult<Value> {
    for_recipient(tx, origin, signer, ReviewWire { message: input.message.clone(), recipient: input.recipient.clone() }, fed)?;
    let row = tx.partner_proposal_result(&input.message.id)?.ok_or_else(not_available)?;
    if !valid_digest(&input.result_digest) || row.result_digest != input.result_digest {
        return Err(result_change_unverified());
    }
    let saved = change_request(tx, &input.message.id)?;
    Ok(json!({"message": input.message, "recipient": input.recipient, "resultDigest":row.result_digest, "changeRequest": saved}))
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChangeRequestReceipt {
    agreement: AgreementKey,
    result_digest: String,
    requested_at: i64,
    note: String,
    work_started: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OriginalFeedbackAnswer {
    message: FedId,
    recipient: Address,
    version: u32,
    result_digest: String,
    original: ChangeRequestReceipt,
}

pub(super) fn original_feedback_for_partner(
    tx: &mut dyn Tx, origin: &Host, signer: &Host, input: VersionOpenWire, fed: &FedCtx,
) -> MiniResult<Value> {
    for_recipient(tx, origin, signer, ReviewWire { message: input.message.clone(), recipient: input.recipient.clone() }, fed)?;
    if input.version != 2 || !valid_digest(&input.result_digest) { return Err(result_revision_changed()); }
    let row = tx.partner_proposal_result(&input.message.id)?.ok_or_else(not_available)?;
    let next = published_replacement(tx, &input.message.id, &row.result_digest)?.ok_or_else(result_revision_changed)?;
    if input.result_digest != next.result_digest { return Err(result_revision_changed()); }
    let saved = change_request(tx, &input.message.id)?.ok_or_else(result_change_unverified)?;
    let original = serde_json::from_value(saved).map_err(|_| result_change_unverified())?;
    // Read the decision, never either artifact. Share revocation does not erase feedback.
    Ok(json!(OriginalFeedbackAnswer {
        message: input.message, recipient: input.recipient, version: 2, result_digest: next.result_digest, original,
    }))
}

pub(super) async fn received_original_feedback(
    State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(input): JsonIn<ReceivedVersionOpenIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if input.version != 2 || !valid_digest(&input.result_digest) { return Err(result_revision_changed().into()); }
    let checked = check_received(&s, &c.user, &org, ReceivedIn {
        conversation_id: input.conversation_id, message_id: input.message_id,
    }).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let answer = tokio::task::spawn_blocking(move || {
        let Peer::Remote(origin) = &proposal.message.portal else { return Err(not_available()); };
        let wire = VersionOpenWire { message: proposal.message.clone(), recipient: proposal.recipient,
            version: input.version, result_digest: input.result_digest };
        let reply: OriginalFeedbackAnswer = peer_call(&state, origin, RESULT_ORIGINAL_FEEDBACK, &wire)?;
        let old = &reply.original;
        let agreement_matches = match old.agreement.revision {
            1 => proposal.accepted && old.agreement.digest == proposal.review_digest,
            2 => !proposal.accepted && old.agreement.digest != proposal.review_digest,
            _ => false,
        };
        if reply.message != wire.message || reply.recipient != wire.recipient || reply.version != wire.version ||
            reply.result_digest != wire.result_digest || !agreement_matches || proposal.withdrawn_at.is_some() ||
            !valid_digest(&old.agreement.digest) || !valid_digest(&old.result_digest) || old.result_digest == wire.result_digest ||
            !valid_change_note(&old.note) || old.requested_at <= 0 || old.work_started {
            return Err(result_change_unverified());
        }
        Ok(reply)
    }).await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(json!({"messageId": checked.input.message_id, "version": answer.version,
        "resultDigest": answer.result_digest, "original": answer.original})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChangeAnswer {
    message: FedId,
    recipient: Address,
    #[serde(default)]
    result_digest: Option<String>,
    change_request: Value,
}

fn fetch_change(
    state: &PortalState, proposal: &VerifiedProposal, digest: &str, note: Option<&str>,
) -> MiniResult<Option<ChangeRequestReceipt>> {
    let Peer::Remote(origin) = &proposal.message.portal else { return Err(not_available()); };
    let message = proposal.message.clone();
    let recipient = proposal.recipient.clone();
    let answer: ChangeAnswer = match note {
        Some(note) => peer_call(state, origin, RESULT_REQUEST_CHANGES, &ChangeRequestWire {
            message: message.clone(), recipient: recipient.clone(), result_digest: digest.to_owned(), note: note.to_owned(),
        })?,
        None => peer_call(state, origin, RESULT_CHANGE_STATUS, &OpenWire {
            message: message.clone(), recipient: recipient.clone(), result_digest: digest.to_owned(),
        })?,
    };
    let saved: Option<ChangeRequestReceipt> = serde_json::from_value(answer.change_request).map_err(|_| result_change_unverified())?;
    if answer.message != message || answer.recipient != recipient ||
        (note.is_none() && answer.result_digest.as_deref() != Some(digest)) ||
        (note.is_some() && saved.is_none()) {
        return Err(result_change_unverified());
    }
    if let Some(row) = &saved {
        let agreement_matches = match row.agreement.revision {
            1 => proposal.accepted && row.agreement.digest == proposal.review_digest,
            2 => !proposal.accepted && row.agreement.digest != proposal.review_digest,
            _ => false,
        };
        if !agreement_matches || !valid_digest(&row.agreement.digest) || proposal.withdrawn_at.is_some() ||
            row.result_digest != digest || row.requested_at <= 0 || row.work_started ||
            !valid_change_note(&row.note) || note.is_some_and(|expected| expected != row.note) {
            return Err(result_change_unverified());
        }
    }
    Ok(saved)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ReceivedChangeIn {
    conversation_id: String,
    message_id: String,
    result_digest: String,
    note: String,
}

pub(super) async fn received_change_status(
    State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>,
    JsonIn(input): JsonIn<ReceivedOpenIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !valid_digest(&input.result_digest) { return Err(result_change_unverified().into()); }
    let checked = check_received(&s, &c.user, &org, ReceivedIn {
        conversation_id: input.conversation_id, message_id: input.message_id,
    }).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let digest = input.result_digest;
    let saved = tokio::task::spawn_blocking(move || fetch_change(&state, &proposal, &digest, None))
        .await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(json!({"messageId": checked.input.message_id, "changeRequest": saved})))
}

pub(super) async fn received_request_changes(
    State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>,
    JsonIn(input): JsonIn<ReceivedChangeIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !valid_digest(&input.result_digest) || !valid_change_note(&input.note) {
        return Err(MiniError::invalid("Review the attached result and write a plain-text change request of 1–500 characters.").into());
    }
    let checked = check_received(&s, &c.user, &org, ReceivedIn {
        conversation_id: input.conversation_id, message_id: input.message_id,
    }).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let digest = input.result_digest.clone();
    let preflight = tokio::task::spawn_blocking(move || {
        if let Some(saved) = fetch_change(&state, &proposal, &digest, None)? {
            return Ok(Ok(saved));
        }
        match from_origin(&state, &proposal)? {
            PartnerResult::Available { result_digest, accepted: false, agreement, .. } if result_digest == digest => Ok(Err(agreement)),
            PartnerResult::Available { .. } => Err(result_change_conflict()),
            _ => Err(result_unavailable()),
        }
    }).await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    let saved = match preflight {
        Ok(saved) if saved.note == input.note => saved,
        Ok(_) => return Err(result_already_decided().into()),
        Err(agreement) => {
            let state = s.clone();
            let proposal = checked.proposal.clone();
            let saved = tokio::task::spawn_blocking(move || fetch_change(&state, &proposal, &input.result_digest, Some(&input.note)))
                .await.map_err(|_| ApiError(origin_unreachable()))??
                .ok_or_else(result_change_unverified)?;
            if saved.agreement.revision != agreement.revision || saved.agreement.digest != agreement.digest {
                return Err(result_change_unverified().into());
            }
            saved
        }
    };
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(json!({"messageId": checked.input.message_id, "changeRequest": saved})))
}

pub(super) fn accept_partner(
    tx: &mut dyn Tx, origin: &Host, signer: &Host, input: OpenWire, fed: &FedCtx, now: i64,
) -> MiniResult<Value> {
    let wire = ReviewWire { message: input.message.clone(), recipient: input.recipient.clone() };
    for_recipient(tx, origin, signer, wire, fed)?;
    let row = tx.partner_proposal_result(&input.message.id)?.ok_or_else(not_available)?;
    if !valid_digest(&input.result_digest) || row.result_digest != input.result_digest {
        return Err(coded(MiniError::new(ErrorCode::Conflict, "Review the exact attached result before accepting it."),
            "partner_result_acceptance_changed", json!({})));
    }

    if change_request(tx, &input.message.id)?.is_some() {
        return Err(result_already_decided());
    }

    // Replay a previously recorded decision without reopening the share or changing access.
    let old = accepted_result(tx, &input.message.id)?;
    let decision = if let Some(old) = old { old } else {
        let receipt = tx.partner_order_proposal_by_message(&input.message.id)?.ok_or_else(not_available)?;
        let author = tx.user_by_id(&receipt.author)?.ok_or_else(not_available)?;
        available_preview(tx, &author, &receipt, &row, fed)?.ok_or_else(result_unavailable)?;
        tx.insert_partner_result_acceptance(&input.message.id, &row.result_digest, now)?;
        json!({
            "agreement": row.agreement, "resultDigest": row.result_digest, "acceptedAt": now,
            "accepted": true, "workStarted": false,
        })
    };
    Ok(json!({"message": input.message, "recipient": input.recipient, "decision": decision}))
}

pub(super) fn read_partner_decision(
    tx: &mut dyn Tx, origin: &Host, signer: &Host, input: ReviewWire, fed: &FedCtx,
) -> MiniResult<Value> {
    let wire = ReviewWire { message: input.message.clone(), recipient: input.recipient.clone() };
    for_recipient(tx, origin, signer, wire, fed)?;
    let decision = accepted_result(tx, &input.message.id)?;
    Ok(json!({ "message": input.message, "recipient": input.recipient, "decision": decision }))
}

pub(super) async fn read_author_revision_decision(
    State(s): State<PortalState>, Auth(c): Auth,
    Path((org, request, previous, result)): Path<(String, String, String, String)>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let value = s.store.read(move |tx| {
        let receipt = authorized_proposal(tx, &c.user, &org, &request)?;
        let binding = previous_attachment(tx, &receipt, &previous)?;
        let current = published_replacement(tx, &receipt.message, &previous)?
            .filter(|row| valid_digest(&result) && row.result_digest == result)
            .ok_or_else(result_revision_changed)?;
        let agreement = current_agreement(tx, &receipt)?;
        if binding.agreement.revision != agreement.revision || binding.agreement.digest != agreement.digest ||
            receipt.final_delivery.as_deref() != Some("delivered") {
            return Err(no_agreement());
        }
        let out = outgoing(tx, &c.user, &receipt.org, &receipt.request, &fed)?;
        if !out.blockers.is_empty() || out.digest != receipt.binding {
            return Err(coded(
                MiniError::forbidden("Current partner policy does not allow reading the revised result decision."),
                "partner_result_blocked", json!({}),
            ));
        }
        if !matches!(&out.recipient, Address::User { host: Some(_), .. }) { return Err(result_revision_changed()); }
        // The approval is a local recorded decision. Neither share availability nor peer connectivity affects it.
        let approval = revision_approval(tx, &receipt.message, &out.recipient, &binding, &current)?
            .map(|accepted_at| RevisionApproval { accepted_at, work_started: false });
        let state = if approval.is_some() { ResultReviewState::Approved } else { ResultReviewState::AwaitingReview };
        Ok(json!({
            "requestId": request, "previousResultDigest": previous, "version": 2, "resultDigest": result,
            "agreement": agreement, "publishedAt": current.published_at.ok_or_else(result_revision_changed)?,
            "reviewState": state, "approval": approval, "workStarted": false,
        }))
    }).await?;
    Ok(no_store(value))
}

pub(super) async fn read_author_decision(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let value = s.store.read(move |tx| {
        let receipt = authorized_proposal(tx, &c.user, &org, &request)?;
        let decision = accepted_result(tx, &receipt.message)?;
        let change = change_request(tx, &receipt.message)?;
        let binding = tx.partner_proposal_result(&receipt.message)?
            .map(|row| json!({"agreement": row.agreement, "resultDigest": row.result_digest}));
        Ok(json!({"requestId": request, "binding": binding, "decision": decision, "changeRequest": change}))
    }).await?;
    Ok(no_store(value))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Decision {
    agreement: AgreementKey,
    result_digest: String,
    accepted_at: i64,
    accepted: bool,
    work_started: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DecisionAnswer {
    message: FedId,
    recipient: Address,
    decision: Option<Decision>,
}

fn fetch_decision(state: &PortalState, proposal: &VerifiedProposal, digest: Option<&str>) -> MiniResult<Option<Decision>> {
    let Peer::Remote(origin) = &proposal.message.portal else { return Err(not_available()); };
    let message = proposal.message.clone();
    let recipient = proposal.recipient.clone();
    let answer: DecisionAnswer = match digest {
        Some(digest) => peer_call(state, origin, RESULT_ACCEPT, &OpenWire {
            message: message.clone(), recipient: recipient.clone(), result_digest: digest.to_owned(),
        })?,
        None => peer_call(state, origin, RESULT_DECISION, &ReviewWire { message: message.clone(), recipient: recipient.clone() })?,
    };
    if answer.message != message || answer.recipient != recipient || (digest.is_some() && answer.decision.is_none()) {
        return Err(not_available());
    }
    if let Some(d) = &answer.decision {
        let agreement_matches = match d.agreement.revision {
            1 => proposal.accepted && d.agreement.digest == proposal.review_digest,
            2 => !proposal.accepted && d.agreement.digest != proposal.review_digest,
            _ => false,
        };
        if !agreement_matches || proposal.withdrawn_at.is_some() || !valid_digest(&d.agreement.digest) ||
            !valid_digest(&d.result_digest) || digest.is_some_and(|value| value != d.result_digest) ||
            d.accepted_at <= 0 || !d.accepted || d.work_started {
            return Err(not_available());
        }
    }
    Ok(answer.decision)
}

pub(super) async fn received_decision(
    State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(input): JsonIn<ReceivedIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let checked = check_received(&s, &c.user, &org, input).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let decision = tokio::task::spawn_blocking(move || fetch_decision(&state, &proposal, None))
        .await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(json!({"messageId": checked.input.message_id, "decision": decision})))
}

pub(super) async fn received_accept(
    State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(input): JsonIn<ReceivedOpenIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !valid_digest(&input.result_digest) { return Err(result_open_changed().into()); }
    let checked = check_received(&s, &c.user, &org, ReceivedIn {
        conversation_id: input.conversation_id, message_id: input.message_id,
    }).await?;
    let state = s.clone();
    let proposal = checked.proposal.clone();
    let expected = input.result_digest.clone();
    let existing = tokio::task::spawn_blocking(move || {
        if let Some(saved) = fetch_decision(&state, &proposal, None)? {
            if saved.result_digest != expected { return Err(result_open_changed()); }
            return Ok(Some(saved));
        }
        match from_origin(&state, &proposal)? {
            PartnerResult::Available { result_digest, .. } if result_digest == expected => Ok(None),
            PartnerResult::Available { .. } => Err(result_open_changed()),
            _ => Err(result_unavailable()),
        }
    }).await.map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    let decision = if let Some(saved) = existing { Some(saved) } else {
        let state = s.clone();
        let proposal = checked.proposal.clone();
        tokio::task::spawn_blocking(move || fetch_decision(&state, &proposal, Some(&input.result_digest)))
            .await.map_err(|_| ApiError(origin_unreachable()))??
    };
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(json!({"messageId": checked.input.message_id, "decision": decision})))
}
