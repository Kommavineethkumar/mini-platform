//! Shared read-only snapshots (E1): a sanitized copy of a conversation, run, note or report that people
//! outside the original app can open through an expiring, revocable link.
//!
//! Only the SHA-256 of the link token is stored, so the link exists only in the response of the create
//! call. `visibility: "org"` needs a signed-in, active member of the org (and, for a snapshot tied to a
//! workspace or project, someone who can see it); `"link"` needs only the link.

use super::{audit, find_org, random_token};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::redact;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

pub const MAX_CONTENT_BYTES: usize = 512 * 1024;
pub const DEFAULT_TTL_SEC: i64 = 30 * 24 * 3600;
pub const MAX_TTL_SEC: i64 = 365 * 24 * 3600;
pub const MIN_TTL_SEC: i64 = 60;
/// `document`: one revision of a PDF under review (Prompt 32, `service::document_review`): its bytes and page text.
/// `page`: an organisation page (D93), below.
const KINDS: &[&str] = &["conversation", "run", "note", "report", "document", PAGE_KIND];

/// An organisation page (D93): something a member wrote, published for everyone in the organisation, or in one of its
/// workspaces, to read. It is the one kind that is not a picture of a moment: its author or an organisation admin brings it
/// up to date (`update_page`), it stays until it is taken down unless the data policy sets a ceiling, and it never has a link
/// that opens without signing in. It belongs to an organisation or a team workspace, never to a project (D86's address).
pub(crate) const PAGE_KIND: &str = "page";
/// The expiry of a page nothing else limits: 9999-12-31, so one column still says when anything shared ends.
pub(crate) const PAGE_NO_EXPIRY: i64 = 253_402_214_400_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotIn {
    pub title: String,
    pub kind: String,
    pub content: String,
    #[serde(default)]
    pub visibility: Option<String>,
    #[serde(default)]
    pub workspace_id: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    #[serde(alias = "ttlSec")]
    pub expires_in_sec: Option<i64>,
    #[serde(default)]
    pub expires_at: Option<i64>,
    /// Replace obvious secrets with `[REDACTED:kind]` instead of refusing the snapshot.
    #[serde(default)]
    pub redact: Option<bool>,
}

pub(crate) fn meta(tx: &mut Tx<'_>, s: &SnapshotRow) -> MiniResult<Value> {
    let by = sharer(tx, &s.created_by)?;
    Ok(meta_by(s, by, s.content.len()))
}

fn sharer(tx: &mut Tx<'_>, id: &str) -> MiniResult<Value> {
    Ok(match tx.user_by_id(id)? {
        Some(u) => json!({"id": u.id, "name": u.name}),
        None => json!({"id": id, "name": "Unknown"}),
    })
}

fn meta_by(s: &SnapshotRow, by: Value, bytes: usize) -> Value {
    json!({
        "id": s.id, "orgId": s.org_id, "title": s.title, "kind": s.kind, "visibility": s.visibility,
        "workspaceId": s.workspace_id, "projectId": s.project_id, "createdBy": by,
        "createdAt": s.created_at, "expiresAt": s.expires_at, "revokedAt": s.revoked_at, "bytes": bytes,
        // Always present (null when not pinned), so a client can tell this portal knows about pins from one that predates them.
        "pinnedAt": s.pinned_at, "pinnedBy": s.pinned_by,
        "revision": s.revision, "updatedAt": s.updated_at, "updatedBy": s.updated_by,
    })
}

pub(crate) fn live(s: &SnapshotRow, now: i64) -> bool {
    s.revoked_at.is_none() && s.expires_at > now
}

fn clean_title(t: &str) -> MiniResult<String> {
    let t = t.trim();
    if t.is_empty() || t.chars().count() > 200 || t.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid("title must be 1–200 characters."));
    }
    Ok(t.to_string())
}

fn secrets_error(found: &[(&str, redact::Finding)]) -> MiniError {
    let list: Vec<Value> = found.iter().map(|(field, f)| json!({"field": field, "kind": f.kind, "line": f.line})).collect();
    MiniError::invalid("This snapshot contains what looks like a secret (API key, token or private key). Remove it, or set redact=true to replace it with a placeholder.")
        .with_detail(json!({"code": "secrets_detected", "findings": list}))
}

/// May `user` see the snapshot's workspace / project (true when it has none)?
fn scope_visible(tx: &mut Tx<'_>, user: &User, s: &SnapshotRow) -> bool {
    if let Some(p) = &s.project_id {
        return perm::can(tx, user, Perm::ViewProject, &Target::Project(p.clone())).unwrap_or(false);
    }
    if let Some(w) = &s.workspace_id {
        return perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone())).unwrap_or(false);
    }
    true
}

/// How long an org keeps snapshots: its published data policy's default and ceiling, where it sets them.
pub(super) struct Retention {
    default_days: Option<i64>,
    /// The latest moment anything shared at `now` may live to, when the policy sets a ceiling.
    pub(super) max_expiry: Option<i64>,
}

impl Retention {
    pub(super) fn of(tx: &mut Tx<'_>, org_id: &str, now: i64) -> MiniResult<Self> {
        let data_policy = tx.policy_published(org_id, PolicyArea::Data)?.map(|p| p.json).unwrap_or(Value::Null);
        let days = |key: &str| data_policy.get(key).and_then(Value::as_i64).filter(|d| *d > 0);
        Ok(Self {
            default_days: days("defaultSnapshotRetentionDays"),
            max_expiry: days("maxSnapshotRetentionDays").map(|d| now.saturating_add(d.saturating_mul(86_400_000))),
        })
    }

    /// The expiry of a snapshot whose creator named none.
    fn default_expiry(&self, now: i64) -> i64 {
        let ttl = self.default_days.map(|d| d.saturating_mul(86_400)).unwrap_or(DEFAULT_TTL_SEC);
        let requested = now.saturating_add(ttl.saturating_mul(1000));
        self.max_expiry.map(|max| requested.min(max)).unwrap_or(requested)
    }
}

/// A report published into another team's project at a team boundary (Prompt 52). The two teams' approvals of
/// exactly this text for exactly this project are the authority, so the publisher's own reach into the project is
/// not asked for. The text must already be clean: what lands has to be what was approved, so nothing is rewritten.
pub(super) fn publish_report(tx: &mut Tx<'_>, publisher: &User, project: &Project, title: &str, content: &str, now: i64) -> MiniResult<SnapshotRow> {
    publish_project_report(tx, publisher, project, title, "report", content, now)
}

pub(crate) const TASK_PROPOSAL_KIND: &str = "task_edit_proposal";

/// Written only by the task proposal route after checking the author's reviewed task revision.
pub(crate) fn publish_project_proposal(tx: &mut Tx<'_>, author: &User, project: &Project, content: &str, now: i64) -> MiniResult<SnapshotRow> {
    publish_project_report(tx, author, project, "Task edit proposal", TASK_PROPOSAL_KIND, content, now)
}

fn save_new_snapshot(
    tx: &mut Tx<'_>,
    actor: &User,
    row: SnapshotRow,
    redactions: usize,
) -> MiniResult<SnapshotRow> {
    tx.insert_snapshot(&row)?;
    audit(
        tx,
        Some(&row.org_id),
        Some(actor),
        "snapshot.create",
        "snapshot",
        &row.id,
        json!({
            "title": row.title, "kind": row.kind, "visibility": row.visibility, "bytes": row.content.len(),
            "workspaceId": row.workspace_id, "projectId": row.project_id, "expiresAt": row.expires_at, "redactions": redactions,
        }),
    )?;
    Ok(row)
}

fn new_project_snapshot_row(
    tx: &mut Tx<'_>,
    actor: &User,
    project: &Project,
    title: String,
    kind: &str,
    content: String,
    now: i64,
) -> MiniResult<SnapshotRow> {
    Ok(SnapshotRow {
        id: new_id("snap"),
        org_id: project.org_id.clone(),
        // An org-visible snapshot is opened by id; no link is ever handed out for this one.
        token_hash: super::hash_token(&random_token()),
        title,
        kind: kind.into(),
        content,
        visibility: "org".into(),
        workspace_id: Some(project.workspace_id.clone()),
        project_id: Some(project.id.clone()),
        created_by: actor.id.clone(),
        created_at: now,
        expires_at: Retention::of(tx, &project.org_id, now)?.default_expiry(now),
        revoked_at: None,
        revoked_by: None,
        pinned_at: None,
        pinned_by: None,
        revision: 1,
        updated_at: None,
        updated_by: None,
    })
}

fn publish_project_report(tx: &mut Tx<'_>, publisher: &User, project: &Project, title: &str, kind: &str, content: &str, now: i64) -> MiniResult<SnapshotRow> {
    let title = clean_title(title)?;
    let found: Vec<(&str, redact::Finding)> =
        redact::scan(&title).into_iter().map(|f| ("title", f)).chain(redact::scan(content).into_iter().map(|f| ("content", f))).collect();
    if !found.is_empty() {
        return Err(secrets_error(&found));
    }
    let row = new_project_snapshot_row(tx, publisher, project, title, kind, content.to_string(), now)?;
    save_new_snapshot(tx, publisher, row, 0)
}

/// One revision of a PDF under review (Prompt 32): an org-visible, project-scoped `document` snapshot, opened by id
/// only (no link is handed out), so only people who can see the project can open it. The caller has already scanned
/// the title, file name and page text for secrets; the base64 PDF bytes are not text and are not scanned.
pub(super) fn publish_document(tx: &mut Tx<'_>, author: &User, project: &Project, title: &str, content: String, now: i64) -> MiniResult<SnapshotRow> {
    let title = clean_title(title)?;
    if content.len() > MAX_CONTENT_BYTES {
        return Err(MiniError::invalid(format!("A shared revision is limited to {} KB, PDF and page text together.", MAX_CONTENT_BYTES / 1024)));
    }
    let row = new_project_snapshot_row(tx, author, project, title, "document", content, now)?;
    save_new_snapshot(tx, author, row, 0)
}

pub fn create(tx: &mut Tx<'_>, user: &User, org_key: &str, input: SnapshotIn, public_url: Option<&str>) -> MiniResult<Value> {
    create_with_token(tx, user, org_key, input, public_url, random_token())
}

/// [`create`] with a link token the caller drew with [`random_token`], so a project import can write links among the
/// artifacts it creates before each one exists (`service::project_transfer`).
pub(crate) fn create_with_token(
    tx: &mut Tx<'_>,
    user: &User,
    org_key: &str,
    input: SnapshotIn,
    public_url: Option<&str>,
    token: String,
) -> MiniResult<Value> {
    create_at_id(tx, user, org_key, input, public_url, token, new_id("snap"))
}

fn create_at_id(
    tx: &mut Tx<'_>,
    user: &User,
    org_key: &str,
    input: SnapshotIn,
    public_url: Option<&str>,
    token: String,
    id: String,
) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::CreateSnapshot, &Target::Org(org.id.clone()))?;
    let mut title = clean_title(&input.title)?;
    if !KINDS.contains(&input.kind.as_str()) {
        return Err(MiniError::invalid(format!("kind must be one of {}.", KINDS.join(", "))));
    }
    let visibility = input.visibility.as_deref().filter(|v| !v.is_empty()).unwrap_or("org").to_string();
    if !matches!(visibility.as_str(), "org" | "link") {
        return Err(MiniError::invalid("visibility must be org or link."));
    }
    if input.content.trim().is_empty() {
        return Err(MiniError::invalid("content is empty."));
    }
    if input.content.len() > MAX_CONTENT_BYTES {
        return Err(MiniError::invalid(format!("A snapshot is limited to {} KB of content.", MAX_CONTENT_BYTES / 1024)));
    }
    let page = input.kind == PAGE_KIND;
    if page && (visibility != "org" || input.project_id.as_deref().is_some_and(|p| !p.is_empty())) {
        return Err(MiniError::invalid("A page is for the whole organisation or one of its workspaces, and is opened by signing in."));
    }
    if page && (input.expires_at.is_some() || input.expires_in_sec.is_some()) {
        return Err(MiniError::invalid("A page stays until it is taken down."));
    }
    let now = now_ms();
    let retention = Retention::of(tx, &org.id, now)?;
    let max_expiry = retention.max_expiry;
    let expires_at = if let Some(expiry) = input.expires_at {
        if expiry <= now { return Err(MiniError::invalid("expiresAt must be in the future.")); }
        if max_expiry.is_some_and(|max| expiry > max) {
            return Err(MiniError::invalid("expiresAt exceeds maxSnapshotRetentionDays."));
        }
        expiry
    } else if let Some(ttl) = input.expires_in_sec {
        if !(MIN_TTL_SEC..=MAX_TTL_SEC).contains(&ttl) {
            return Err(MiniError::invalid(format!("expiresInSec must be between {MIN_TTL_SEC} and {MAX_TTL_SEC} (one year).")));
        }
        let expiry = now.saturating_add(ttl.saturating_mul(1000));
        if max_expiry.is_some_and(|max| expiry > max) {
            return Err(MiniError::invalid("expiresInSec exceeds maxSnapshotRetentionDays."));
        }
        expiry
    } else if page {
        max_expiry.unwrap_or(PAGE_NO_EXPIRY)
    } else {
        retention.default_expiry(now)
    };

    // scope: a project implies its workspace; both must belong to this org and be visible to the creator
    let (mut workspace_id, project_id) = (input.workspace_id.filter(|s| !s.is_empty()), input.project_id.filter(|s| !s.is_empty()));
    if let Some(pid) = &project_id {
        let p = tx.project_by_id(pid)?.ok_or_else(|| MiniError::not_found("Project not found."))?;
        if p.org_id != org.id || workspace_id.as_ref().is_some_and(|w| w != &p.workspace_id) {
            return Err(MiniError::invalid("The project does not belong to this organisation / workspace."));
        }
        perm::require(tx, user, Perm::ViewProject, &Target::Project(p.id.clone()))?;
        workspace_id = Some(p.workspace_id);
    } else if let Some(wid) = &workspace_id {
        let w = tx.workspace_by_id(wid)?.ok_or_else(|| MiniError::not_found("Workspace not found."))?;
        if w.org_id != org.id {
            return Err(MiniError::invalid("The workspace does not belong to this organisation."));
        }
        perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()))?;
    }

    let mut content = input.content;
    let redactions = clear_secrets(&mut title, &mut content, input.redact == Some(true))?;

    let row = SnapshotRow {
        id,
        org_id: org.id.clone(),
        token_hash: super::hash_token(&token),
        title,
        kind: input.kind,
        content,
        visibility,
        workspace_id,
        project_id,
        created_by: user.id.clone(),
        created_at: now,
        expires_at,
        revoked_at: None,
        revoked_by: None,
        pinned_at: None,
        pinned_by: None,
        revision: 1,
        updated_at: None,
        updated_by: None,
    };
    let row = save_new_snapshot(tx, user, row, redactions)?;
    let path = format!("/portal/v1/snapshots/{token}");
    Ok(json!({
        "snapshot": meta(tx, &row)?,
        "token": token,
        "path": path,
        "url": public_url.map(|u| format!("{u}{path}")),
        "redactions": redactions,
    }))
}

/// Secrets in what is about to be shared: refused, or replaced when the caller asked for it. How many were replaced.
fn clear_secrets(title: &mut String, content: &mut String, replace: bool) -> MiniResult<usize> {
    let title_hits = redact::scan(title);
    let content_hits = redact::scan(content);
    let found: Vec<(&str, redact::Finding)> =
        title_hits.iter().cloned().map(|f| ("title", f)).chain(content_hits.iter().cloned().map(|f| ("content", f))).collect();
    if !found.is_empty() {
        if !replace {
            return Err(secrets_error(&found));
        }
        *title = redact::redact(title, &title_hits);
        *content = redact::redact(content, &content_hits);
    }
    Ok(found.len())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PageIn {
    pub title: String,
    pub content: String,
    /// The revision the writer last saw. Someone else's newer one is never written over.
    pub revision: i64,
    #[serde(default)]
    pub redact: Option<bool>,
}

/// `PUT /orgs/{org}/snapshots/{id} {title, content, revision, redact?}`: a new revision of an organisation page, by its author
/// or an organisation admin. Where it is shared never changes here. Anything that is not a page a reader could open answers
/// `404`, and a page someone changed since `409` with the revision it is at.
pub fn update_page(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: PageIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::CreateSnapshot, &Target::Org(org.id.clone()))?;
    let now = now_ms();
    let admin = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let page = tx
        .snapshot_by_id(id)?
        .filter(|s| s.org_id == org.id && s.kind == PAGE_KIND && live(s, now))
        .filter(|s| admin || s.created_by == user.id || scope_visible(tx, user, s))
        .ok_or_else(|| MiniError::not_found("This page does not exist or was taken down."))?;
    if page.created_by != user.id && !admin {
        return Err(MiniError::forbidden("Only the person who published this page or an organisation admin can change it."));
    }
    if !scope_visible(tx, user, &page) {
        return Err(MiniError::forbidden("You are no longer in the workspace this page is for."));
    }
    let mut title = clean_title(&input.title)?;
    let mut content = input.content;
    if content.trim().is_empty() {
        return Err(MiniError::invalid("content is empty."));
    }
    if content.len() > MAX_CONTENT_BYTES {
        return Err(MiniError::invalid(format!("A page is limited to {} KB of content.", MAX_CONTENT_BYTES / 1024)));
    }
    let redactions = clear_secrets(&mut title, &mut content, input.redact == Some(true))?;
    if page.revision == input.revision && page.title == title && page.content == content {
        return Ok(json!({"snapshot": meta(tx, &page)?, "changed": false, "redactions": redactions}));
    }
    let expires_at = Retention::of(tx, &org.id, now)?.max_expiry.unwrap_or(PAGE_NO_EXPIRY);
    if page.revision != input.revision || !tx.update_page(&page.id, input.revision, &title, &content, expires_at, now, &user.id)? {
        return Err(MiniError::new(ErrorCode::Conflict, "Someone changed this page since you last saw it.")
            .with_detail(json!({"code": "page_changed", "revision": page.revision})));
    }
    let page = tx.snapshot_by_id(&page.id)?.ok_or_else(|| MiniError::not_found("This page does not exist or was taken down."))?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "snapshot.update",
        "snapshot",
        &page.id,
        json!({
            "title": page.title, "kind": page.kind, "visibility": page.visibility, "bytes": page.content.len(),
            "workspaceId": page.workspace_id, "projectId": page.project_id, "revision": page.revision, "redactions": redactions,
        }),
    )?;
    Ok(json!({"snapshot": meta(tx, &page)?, "changed": true, "redactions": redactions}))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnswerShareIn {
    pub title: String,
    pub content: String,
}

fn answer_scope(tx: &mut Tx<'_>, user: &User, project_id: &str) -> MiniResult<Project> {
    let project = tx.project_by_id(project_id)?.ok_or_else(|| MiniError::not_found("Project not found."))?;
    perm::require(tx, user, Perm::ViewProject, &Target::Project(project.id.clone()))?;
    perm::require(tx, user, Perm::CreateSnapshot, &Target::Org(project.org_id.clone()))?;
    Ok(project)
}

const ANSWER_ADMISSION_MS: i64 = 60 * 60 * 1000;
const ANSWER_CLOCK_SKEW_MS: i64 = 5 * 60 * 1000;

fn answer_attempt(user: &User, attempt: &str) -> MiniResult<(String, i64)> {
    let invalid = || MiniError::invalid("Use the original answer-share attempt ID.");
    let (at, nonce) = attempt.split_once('.').ok_or_else(invalid)?;
    if at.len() != 13 || !at.bytes().all(|c| c.is_ascii_digit())
        || nonce.len() != 32 || !nonce.bytes().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()) {
        return Err(invalid());
    }
    let at = at.parse::<i64>().map_err(|_| invalid())?;
    // An attempt is bound to the author across projects; a different reviewed destination cannot reuse it.
    let id = format!("snap_{}", super::hash_token(&format!("agent-answer-v1\0{}\0{attempt}", user.id)));
    Ok((id, at))
}

fn is_answer_snapshot(row: &SnapshotRow, user: &User, project: &Project) -> bool {
    row.created_by == user.id && row.org_id == project.org_id && row.project_id.as_deref() == Some(project.id.as_str())
        && row.kind == "run" && row.visibility == "org"
}

fn answer_receipt(row: &SnapshotRow, now: i64) -> Value {
    json!({
        "state": if live(row, now) { "shared" } else { "unavailable" },
        "snapshotId": row.id,
        "projectId": row.project_id,
        "contentSha256": super::hash_token(&row.content),
    })
}

pub fn share_answer(tx: &mut Tx<'_>, user: &User, project_id: &str, attempt: &str, input: AnswerShareIn) -> MiniResult<Value> {
    let project = answer_scope(tx, user, project_id)?;
    let (id, at) = answer_attempt(user, attempt)?;
    let title = clean_title(&input.title)?;
    if let Some(row) = tx.snapshot_by_id(&id)? {
        if !is_answer_snapshot(&row, user, &project) || row.title != title || row.content != input.content {
            return Err(MiniError::new(ErrorCode::Conflict, "This attempt already belongs to a different reviewed answer."));
        }
        return Ok(answer_receipt(&row, now_ms()));
    }
    // Shared answers use the organisation's retention policy (at least one day). Admission
    // closes sooner, so a lost reply can never recreate the answer after retention purges it.
    let now = now_ms();
    if now.saturating_sub(at) > ANSWER_ADMISSION_MS || at.saturating_sub(now) > ANSWER_CLOCK_SKEW_MS {
        return Err(MiniError::new(ErrorCode::Conflict, "This share attempt expired. Review the answer again before sharing."));
    }
    let snapshot = SnapshotIn {
        title, kind: "run".into(), content: input.content, visibility: Some("org".into()),
        workspace_id: Some(project.workspace_id), project_id: Some(project.id),
        expires_in_sec: None, expires_at: None, redact: None,
    };
    create_at_id(tx, user, &project.org_id, snapshot, None, random_token(), id.clone())?;
    let row = tx.snapshot_by_id(&id)?.ok_or_else(|| MiniError::not_found("Answer share not found."))?;
    Ok(answer_receipt(&row, now_ms()))
}

pub fn read_answer_share(tx: &mut Tx<'_>, user: &User, project_id: &str, attempt: &str) -> MiniResult<Value> {
    let project = answer_scope(tx, user, project_id)?;
    let (id, _) = answer_attempt(user, attempt)?;
    let row = tx.snapshot_by_id(&id)?.filter(|r| is_answer_snapshot(r, user, &project))
        .ok_or_else(|| MiniError::not_found("Answer share not found."))?;
    Ok(answer_receipt(&row, now_ms()))
}

/// What `GET /orgs/{org}/snapshots` narrows its list by. Each is optional; a page of the list is `limit` and `before`.
#[derive(Debug, Default, Deserialize)]
pub struct ListQuery {
    pub kind: Option<String>,
    pub workspace: Option<String>,
    pub project: Option<String>,
    /// `1`: only what the caller shared.
    pub mine: Option<u8>,
    pub limit: Option<usize>,
    /// Only those shared before this time (a listed `createdAt`).
    pub before: Option<i64>,
}

impl ListQuery {
    fn takes(&self, s: &SnapshotRow, user: &User) -> bool {
        let is = |want: &Option<String>, have: Option<&str>| want.as_deref().filter(|w| !w.is_empty()).is_none_or(|w| have == Some(w));
        is(&self.kind, Some(&s.kind))
            && is(&self.workspace, s.workspace_id.as_deref())
            && is(&self.project, s.project_id.as_deref())
            && (self.mine != Some(1) || s.created_by == user.id)
            && self.before.is_none_or(|b| s.created_at < b)
    }
}

/// Active snapshots of the org that `user` may see: their own, everything for org admins, and the others'
/// whose workspace / project (if any) the user can see.
pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str, q: &ListQuery) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let admin = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let now = now_ms();
    let mut out = Vec::new();
    let (mut places, mut people) = (HashMap::new(), HashMap::new());
    let mut last = 0;
    for (s, bytes) in tx.snapshots_for_org(&org.id)? {
        // The next page starts before the last one's time, so a page never ends among several of one moment (a project import
        // shares all its files at once): the rest of them would be on no page.
        if s.created_at != last && q.limit.is_some_and(|n| out.len() >= n.clamp(1, 100)) {
            break;
        }
        if !live(&s, now) || !q.takes(&s, user) {
            continue;
        }
        let seen = s.created_by == user.id || admin || {
            let place = (s.workspace_id.clone(), s.project_id.clone());
            match places.get(&place) {
                Some(can) => *can,
                None => {
                    let can = scope_visible(tx, user, &s);
                    places.insert(place, can);
                    can
                }
            }
        };
        if seen {
            if !people.contains_key(&s.created_by) {
                people.insert(s.created_by.clone(), sharer(tx, &s.created_by)?);
            }
            last = s.created_at;
            out.push(meta_by(&s, people[&s.created_by].clone(), bytes));
        }
    }
    Ok(json!({"snapshots": out}))
}

/// Retained payload bytes, including expired and revoked rows, are visible only to policy administrators.
pub fn storage_usage(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let used = tx.snapshot_payload_bytes(&org.id)?;
    let limit = tx.policy_published(&org.id, PolicyArea::Data)?
        .and_then(|p| p.json.get("snapshotPayloadLimitBytes").and_then(Value::as_u64))
        .filter(|n| *n > 0);
    Ok(json!({"usedBytes": used, "limitBytes": limit, "remainingBytes": limit.map(|n| n.saturating_sub(used))}))
}

/// `GET /snapshots/{token}`: the snapshot, when it is live and `viewer` may open it.
pub fn open(tx: &mut Tx<'_>, viewer: Option<&User>, token: &str) -> MiniResult<Value> {
    let gone = || MiniError::not_found("This snapshot link is expired, revoked or does not exist.");
    if token.is_empty() || token.len() > 200 {
        return Err(gone());
    }
    let s = match tx.snapshot_by_token_hash(&super::hash_token(token))? {
        Some(s) => s,
        // The Portal's own Shared view lists snapshots by id: a signed-in member may open an `org` one that way, under the
        // same checks below. A `link` snapshot stays reachable only by its secret link.
        None => viewer.and_then(|_| tx.snapshot_by_id(token).ok().flatten()).filter(|s| s.visibility == "org").ok_or_else(gone)?,
    };
    if !live(&s, now_ms()) {
        return Err(gone());
    }
    if s.visibility == "org" {
        let user = viewer.ok_or_else(|| MiniError::new(ErrorCode::Unauthenticated, "Sign in to open this snapshot."))?;
        if !perm::can(tx, user, Perm::ReadOrg, &Target::Org(s.org_id.clone()))? || !scope_visible(tx, user, &s) {
            return Err(gone());
        }
    }
    let mut metadata = meta(tx, &s)?;
    // Identity comes from a stored Portal revision, never from a title or the snapshot's user-written body.
    if s.kind == "report" && s.visibility == "org" {
        if let Some(project) = &s.project_id {
            if let Some((packet, revision)) = tx.packet_lineage(project, &s.id)? {
                metadata["packetLineage"] = json!({"packetId": packet, "revision": revision});
                metadata["packetCorrectionVersion"] = json!(1);
            }
        }
    }
    Ok(json!({"snapshot": metadata, "content": s.content, "readOnly": true}))
}

/// `DELETE /orgs/{org}/snapshots/{id}`: the creator or an org owner/admin revokes it at once.
pub fn revoke(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let s = tx.snapshot_by_id(id)?.filter(|s| s.org_id == org.id).ok_or_else(|| MiniError::not_found("Snapshot not found."))?;
    if s.created_by != user.id && !perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))? {
        return Err(MiniError::forbidden("Only the person who shared this snapshot or an organisation admin can revoke it."));
    }
    let changed = tx.revoke_snapshot(&s.id, now_ms(), &user.id)?;
    if changed {
        let detail = json!({"title": s.title, "createdBy": s.created_by, "workspaceId": s.workspace_id, "projectId": s.project_id});
        audit(tx, Some(&org.id), Some(user), "snapshot.revoke", "snapshot", &s.id, detail)?;
    }
    Ok(json!({"ok": true, "revoked": true, "alreadyRevoked": !changed}))
}

/// How many snapshots one project's home shows pinned: "a few", so the home stays a starting point rather than a second list.
pub const MAX_PINS_PER_PROJECT: usize = 5;

#[derive(Deserialize)]
pub struct PinIn {
    pub pinned: bool,
}

/// `POST /orgs/{org}/snapshots/{id}/pin {pinned}`: pin a live project-scoped snapshot to that project's home, or unpin it.
/// Someone who cannot see the project gets the same `404` as for a snapshot that does not exist; among those who can, only
/// the person who shared it or a manager of the project (project manager, workspace or org admin) may change the pin.
pub fn pin(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: PinIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let now = now_ms();
    let s = tx
        .snapshot_by_id(id)?
        .filter(|s| s.org_id == org.id && live(s, now) && scope_visible(tx, user, s))
        .ok_or_else(|| MiniError::not_found("Snapshot not found."))?;
    let Some(project_id) = s.project_id.clone() else {
        return Err(MiniError::invalid("Only a snapshot shared to a project can be pinned to that project's home."));
    };
    if s.created_by != user.id && !perm::can(tx, user, Perm::ManageProject, &Target::Project(project_id.clone()))? {
        return Err(MiniError::forbidden("Only the person who shared this snapshot or a manager of the project can pin or unpin it."));
    }
    if input.pinned == s.pinned_at.is_some() {
        return Ok(json!({"snapshot": meta(tx, &s)?, "changed": false}));
    }
    if input.pinned {
        let pinned = tx
            .snapshots_for_org(&org.id)?
            .iter()
            .filter(|(o, _)| o.project_id.as_deref() == Some(project_id.as_str()) && o.pinned_at.is_some() && live(o, now))
            .count();
        if pinned >= MAX_PINS_PER_PROJECT {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                format!("This project already has {MAX_PINS_PER_PROJECT} pinned items. Unpin one before pinning another."),
            ));
        }
    }
    tx.set_snapshot_pin(&s.id, input.pinned.then_some((now, user.id.as_str())))?;
    let action = if input.pinned { "snapshot.pin" } else { "snapshot.unpin" };
    audit(
        tx,
        Some(&org.id),
        Some(user),
        action,
        "snapshot",
        &s.id,
        json!({"title": s.title, "kind": s.kind, "workspaceId": s.workspace_id, "projectId": project_id}),
    )?;
    let s = tx.snapshot_by_id(&s.id)?.ok_or_else(|| MiniError::not_found("Snapshot not found."))?;
    Ok(json!({"snapshot": meta(tx, &s)?, "changed": true}))
}
