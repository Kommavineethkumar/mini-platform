//! Reviewing a versioned PDF together (Prompt 32). See docs/design/document-review.md and docs/PORTAL_API.md.
//!
//! A teammate shares one PDF they chose into a project. Each copy is a **revision**: an ordinary project snapshot of kind
//! `document` (org visibility, opened by id, never by link) holding the bytes and the text of each page, plus a row here
//! that numbers it. Teammates comment on a page, or on a passage of a page, of one revision; a comment quotes the
//! revision's content hash, so it is tied to the exact copy the writer saw. Uploading a revised copy never moves a
//! comment: each one keeps pointing at its own revision, and the view reports where its passage is in the latest
//! revision (same page, other pages, not found, or cannot tell). A reply cites the parent's revision and passage.
//!
//! Who may do what: anyone who can see the project (`ViewProject`) may open, comment and reply; sharing needs
//! `CreateSnapshot` (members, not guests) on top; a new revision is for the person who shared the review or a project
//! manager. Someone who cannot see the project gets `404`, as for a review that does not exist.
//!
//! What leaves the author's device is the one file they chose, under its base name (a path is refused), and its page
//! text. Typed errors carry `detail.code`: `version_mismatch`, `stale_revision`, `revision_unavailable` (409),
//! `no_text_layer`, `quote_not_on_page`, `not_a_pdf`, `secrets_detected` (400).

use super::{audit, find_org, snapshots};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::redact;
use crate::store::doc_review::{DocComment, DocReview, DocRevision};
use crate::store::Tx;
use base64::Engine;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// Largest PDF one revision can carry. Base64 makes it a third bigger, and it shares the snapshot's 512 KB with the text.
pub const MAX_PDF_BYTES: usize = 256 * 1024;
pub const MAX_PAGES: usize = 1000;
pub const MAX_QUOTE_CHARS: usize = 400;
pub const MAX_CONTEXT_CHARS: usize = 80;
pub const MAX_BODY_CHARS: usize = 4000;
const CONTENT_TYPE: &str = "pdf-revision";

#[derive(Debug, Deserialize)]
pub struct PageIn {
    #[serde(default)]
    pub text: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShareIn {
    pub title: String,
    pub file_name: String,
    /// Standard base64 of the PDF bytes.
    pub pdf: String,
    /// The text of each page in order (empty for a page with no text layer).
    pub pages: Vec<PageIn>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviseIn {
    /// The latest revision the author was looking at.
    pub base_revision: i64,
    pub file_name: String,
    pub pdf: String,
    pub pages: Vec<PageIn>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommentIn {
    /// One explicit send, scoped to this author and review. Legacy callers omit it.
    #[serde(default)]
    pub request_id: Option<String>,
    pub revision: i64,
    /// The revision's `sha256`, as the writer received it.
    pub content_hash: String,
    pub page: i64,
    #[serde(default)]
    pub quote: Option<String>,
    #[serde(default)]
    pub prefix: Option<String>,
    #[serde(default)]
    pub suffix: Option<String>,
    pub body: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplyIn {
    #[serde(default)]
    pub request_id: Option<String>,
    pub body: String,
}

// ------------------------------------------------------------------------------------------------ pure helpers

/// Whitespace collapsed to single spaces, trimmed: the only normalisation the server does when matching a passage.
pub fn norm(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn hex_sha(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// The hash a page is known by across revisions: of its collapsed text, or "" when it has none.
pub fn page_hash(text: &str) -> String {
    let t = norm(text);
    if t.is_empty() { String::new() } else { hex_sha(t.as_bytes()) }
}

/// Pages (1-based) of `pages` whose collapsed text contains the passage. With context that still matches somewhere,
/// only those pages count, so a phrase that repeats is followed to the place it was taken from.
pub fn find_passage(pages: &[String], quote: &str, prefix: Option<&str>, suffix: Option<&str>) -> Vec<i64> {
    let q = norm(quote);
    if q.is_empty() {
        return vec![];
    }
    let hits: Vec<i64> = pages.iter().enumerate().filter(|(_, t)| t.contains(&q)).map(|(i, _)| i as i64 + 1).collect();
    if hits.len() > 1 && (prefix.is_some() || suffix.is_some()) {
        let ctx = norm(&format!("{}{}{}", prefix.unwrap_or(""), quote, suffix.unwrap_or("")));
        let narrowed: Vec<i64> = hits.iter().copied().filter(|p| pages[*p as usize - 1].contains(&ctx)).collect();
        if !narrowed.is_empty() {
            return narrowed;
        }
    }
    hits
}

/// Where a note written on an older revision stands in `latest`. The note itself never moves; this only reports.
/// `latest_text` is `None` when the latest revision's snapshot cannot be read any more.
pub fn on_latest(c: &DocComment, latest: &DocRevision, latest_text: Option<&[String]>) -> Value {
    if c.revision == latest.revision {
        return json!({"revision": latest.revision, "state": "current", "pages": [c.page]});
    }
    let unknown = |reason: &str| json!({"revision": latest.revision, "state": "unknown", "pages": [], "reason": reason});
    let placed = |pages: Vec<i64>| {
        let state = if pages.is_empty() { "not_found" } else if pages.contains(&c.page) { "same_page" } else { "moved" };
        json!({"revision": latest.revision, "state": state, "pages": pages})
    };
    match c.quote.as_deref() {
        Some(q) => {
            let Some(text) = latest_text else { return unknown("revision_unavailable") };
            if text.iter().all(|t| t.is_empty()) {
                return unknown("no_text_layer");
            }
            placed(find_passage(text, q, c.prefix.as_deref(), c.suffix.as_deref()))
        }
        None => {
            // A page note: follow the page's text. A page with no text cannot be told from another one.
            if c.page_text_hash.is_empty() || latest.page_hashes.iter().all(String::is_empty) {
                return unknown("no_text_layer");
            }
            let pages = latest.page_hashes.iter().enumerate().filter(|(_, h)| **h == c.page_text_hash).map(|(i, _)| i as i64 + 1).collect();
            placed(pages)
        }
    }
}

/// `[Title, rev 2, p. 3] “quote”`: the exact revision and passage, in words a person can check.
pub fn citation_text(title: &str, revision: i64, page: i64, quote: Option<&str>) -> String {
    match quote {
        Some(q) if !q.is_empty() => format!("[{title}, rev {revision}, p. {page}] “{q}”"),
        _ => format!("[{title}, rev {revision}, p. {page}]"),
    }
}

fn clean_file_name(raw: &str) -> MiniResult<String> {
    let f = raw.trim();
    if f.contains('/') || f.contains('\\') || f.contains(':') {
        return Err(MiniError::invalid("Send the file's name only, not where it is on your computer."));
    }
    if f.is_empty() || f.chars().count() > 200 || f.chars().any(|c| c.is_control()) || f.starts_with('.') {
        return Err(MiniError::invalid("fileName must be a file name of 1–200 characters."));
    }
    if !f.to_ascii_lowercase().ends_with(".pdf") {
        return Err(typed_invalid("not_a_pdf", "Only a PDF can be shared for review."));
    }
    Ok(f.to_string())
}

fn typed_invalid(code: &str, message: &str) -> MiniError {
    MiniError::invalid(message).with_detail(json!({"code": code}))
}

fn conflict(code: &str, message: &str, extra: Value) -> MiniError {
    let mut detail = json!({"code": code});
    if let (Some(d), Some(e)) = (detail.as_object_mut(), extra.as_object()) {
        d.extend(e.clone());
    }
    MiniError::new(ErrorCode::Conflict, message).with_detail(detail)
}

fn clean_body(raw: &str) -> MiniResult<String> {
    let b = raw.trim();
    if b.is_empty() || b.chars().count() > MAX_BODY_CHARS {
        return Err(MiniError::invalid(format!("A comment is 1–{MAX_BODY_CHARS} characters.")));
    }
    Ok(b.to_string())
}

fn refuse_secrets(fields: &[(String, &str)]) -> MiniResult<()> {
    let found: Vec<Value> = fields
        .iter()
        .flat_map(|(field, text)| redact::scan(text).into_iter().map(move |f| json!({"field": field, "kind": f.kind, "line": f.line})))
        .collect();
    if found.is_empty() {
        return Ok(());
    }
    Err(MiniError::invalid("This contains what looks like a secret (API key, token or private key). Remove it before sharing.")
        .with_detail(json!({"code": "secrets_detected", "findings": found})))
}

/// A decoded, checked upload: the bytes, their hash, and the page text.
struct Upload {
    bytes: Vec<u8>,
    sha256: String,
    pages: Vec<String>,
    file_name: String,
}

fn check_upload(file_name: &str, pdf: &str, pages: Vec<PageIn>) -> MiniResult<Upload> {
    let file_name = clean_file_name(file_name)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(pdf.trim())
        .map_err(|_| MiniError::invalid("pdf must be the file's bytes in standard base64."))?;
    if bytes.len() > MAX_PDF_BYTES {
        return Err(MiniError::invalid(format!("A PDF shared for review is limited to {} KB.", MAX_PDF_BYTES / 1024)));
    }
    if !bytes.starts_with(b"%PDF-") {
        return Err(typed_invalid("not_a_pdf", "This file is not a PDF."));
    }
    if pages.is_empty() || pages.len() > MAX_PAGES {
        return Err(MiniError::invalid(format!("pages must list the text of 1–{MAX_PAGES} pages.")));
    }
    let pages: Vec<String> = pages.into_iter().map(|p| p.text).collect();
    let mut fields: Vec<(String, &str)> = vec![("fileName".into(), file_name.as_str())];
    fields.extend(pages.iter().enumerate().map(|(i, t)| (format!("pages[{}]", i + 1), t.as_str())));
    refuse_secrets(&fields)?;
    let sha256 = hex_sha(&bytes);
    Ok(Upload { bytes, sha256, pages, file_name })
}

// ------------------------------------------------------------------------------------------------ access

fn person(tx: &mut dyn Tx, id: &str) -> MiniResult<Value> {
    Ok(match tx.user_by_id(id)? {
        Some(u) => json!({"id": u.id, "name": u.name}),
        None => json!({"id": id, "name": "Unknown"}),
    })
}

fn not_found() -> MiniError {
    MiniError::not_found("Document review not found.")
}

/// The review, when `user` can see its project. Anyone else is told it does not exist.
fn load(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<DocReview> {
    let r = tx.dr_review(id)?.ok_or_else(not_found)?;
    if !perm::can(tx, user, Perm::ViewProject, &Target::Project(r.project_id.clone()))? {
        return Err(not_found());
    }
    Ok(r)
}

fn can_revise(tx: &mut dyn Tx, user: &User, r: &DocReview) -> MiniResult<bool> {
    Ok(r.created_by == user.id || perm::can(tx, user, Perm::ManageProject, &Target::Project(r.project_id.clone()))?)
}

/// The revision's snapshot content, when it is still live (not revoked or expired).
fn revision_content(tx: &mut dyn Tx, rev: &DocRevision) -> MiniResult<Option<Value>> {
    let Some(s) = tx.snapshot_by_id(&rev.snapshot_id)? else { return Ok(None) };
    if !snapshots::live(&s, now_ms()) {
        return Ok(None);
    }
    Ok(serde_json::from_str(&s.content).ok())
}

fn page_texts(content: &Value) -> Vec<String> {
    content["pages"].as_array().map(|a| a.iter().map(|p| norm(p["text"].as_str().unwrap_or(""))).collect()).unwrap_or_default()
}

// ------------------------------------------------------------------------------------------------ writes

fn store_revision(
    tx: &mut dyn Tx,
    user: &User,
    review: &DocReview,
    project: &Project,
    revision: i64,
    up: Upload,
    now: i64,
) -> MiniResult<DocRevision> {
    let page_hashes: Vec<String> = up.pages.iter().map(|t| page_hash(t)).collect();
    let content = json!({
        "type": CONTENT_TYPE, "version": 1, "reviewId": review.id, "revision": revision,
        "fileName": up.file_name, "sha256": up.sha256, "bytes": up.bytes.len(),
        "pages": up.pages.iter().enumerate().map(|(i, t)| json!({"page": i + 1, "text": t})).collect::<Vec<_>>(),
        "pdf": base64::engine::general_purpose::STANDARD.encode(&up.bytes),
    });
    let snap = snapshots::publish_document(tx, user, project, &format!("{} (rev {revision})", review.title), content.to_string(), now)?;
    let rev = DocRevision {
        review_id: review.id.clone(),
        revision,
        snapshot_id: snap.id,
        file_name: up.file_name,
        sha256: up.sha256,
        bytes: up.bytes.len() as i64,
        page_count: page_hashes.len() as i64,
        page_hashes,
        created_by: user.id.clone(),
        created_at: now,
    };
    tx.dr_insert_revision(&rev)?;
    Ok(rev)
}

/// `POST /projects/{p}/document-reviews`: share one PDF into the project for review (revision 1).
pub fn share(tx: &mut dyn Tx, user: &User, project_id: &str, input: ShareIn) -> MiniResult<Value> {
    let project = tx.project_by_id(project_id)?.ok_or_else(|| MiniError::not_found("Project not found."))?;
    if !perm::can(tx, user, Perm::ViewProject, &Target::Project(project.id.clone()))? {
        return Err(MiniError::not_found("Project not found."));
    }
    perm::require(tx, user, Perm::CreateSnapshot, &Target::Org(project.org_id.clone()))?;
    let title = input.title.trim().to_string();
    if title.is_empty() || title.chars().count() > 120 || title.chars().any(char::is_control) {
        return Err(MiniError::invalid("title must be 1–120 characters."));
    }
    refuse_secrets(&[("title".into(), title.as_str())])?;
    let up = check_upload(&input.file_name, &input.pdf, input.pages)?;
    let now = now_ms();
    let review = DocReview {
        id: new_id("drv"),
        org_id: project.org_id.clone(),
        workspace_id: project.workspace_id.clone(),
        project_id: project.id.clone(),
        title,
        created_by: user.id.clone(),
        created_at: now,
    };
    tx.dr_insert_review(&review)?;
    let rev = store_revision(tx, user, &review, &project, 1, up, now)?;
    audit(
        tx,
        Some(&review.org_id),
        Some(user),
        "document_review.share",
        "document_review",
        &review.id,
        json!({"title": review.title, "projectId": review.project_id, "revision": 1, "fileName": rev.file_name, "bytes": rev.bytes, "pages": rev.page_count}),
    )?;
    view(tx, user, &review.id)
}

/// `POST /document-reviews/{id}/revisions`: upload a revised copy. Earlier revisions and their comments stay as they are.
pub fn revise(tx: &mut dyn Tx, user: &User, id: &str, input: ReviseIn) -> MiniResult<Value> {
    let review = load(tx, user, id)?;
    if !can_revise(tx, user, &review)? {
        return Err(MiniError::forbidden("Only the person who shared this document or a project manager can upload a revision."));
    }
    let latest = tx.dr_revisions(&review.id)?.last().map(|r| r.revision).unwrap_or(0);
    if input.base_revision != latest {
        return Err(conflict("stale_revision", "Someone uploaded a newer revision. Look at it before uploading yours.", json!({"latestRevision": latest})));
    }
    let up = check_upload(&input.file_name, &input.pdf, input.pages)?;
    let project = tx.project_by_id(&review.project_id)?.ok_or_else(not_found)?;
    let rev = store_revision(tx, user, &review, &project, latest + 1, up, now_ms())?;
    audit(
        tx,
        Some(&review.org_id),
        Some(user),
        "document_review.revise",
        "document_review",
        &review.id,
        json!({"title": review.title, "revision": rev.revision, "fileName": rev.file_name, "bytes": rev.bytes, "pages": rev.page_count}),
    )?;
    view(tx, user, &review.id)
}

fn request_row_id(domain: &str, review: &DocReview, user: &User, request: &str) -> Option<String> {
    if !(16..=80).contains(&request.len()) || !request.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return None;
    }
    // Indexed by the existing immutable comment ID. Domain and tuple encoding prevent overlap
    // with legacy generated IDs or with another author's/document's request.
    let key = json!([domain, review.id, user.id, request]).to_string();
    Some(format!("drc_r_{}", hex_sha(key.as_bytes())))
}

fn request_comment_id(review: &DocReview, user: &User, request: &str) -> Option<String> {
    request_row_id("mini.document-comment-request.v1", review, user, request)
}

fn request_reply_id(review: &DocReview, user: &User, request: &str) -> Option<String> {
    request_row_id("mini.document-reply-request.v1", review, user, request)
}

/// Private confirmation of one attempted send, not a search for matching text.
pub fn read_comment_request(tx: &mut dyn Tx, user: &User, id: &str, request: &str) -> MiniResult<Value> {
    let review = load(tx, user, id)?;
    let missing = || MiniError::not_found("Review comment request not found.");
    let id = request_comment_id(&review, user, request).ok_or_else(missing)?;
    let saved = tx.dr_comment(&id)?
        .filter(|c| c.review_id == review.id && c.author_id == user.id && c.parent_id.is_none())
        .ok_or_else(missing)?;
    Ok(json!({"requestId": request, "commentId": saved.id, "revision": saved.revision,
        "contentHash": saved.content_hash, "page": saved.page}))
}

/// `POST /document-reviews/{id}/comments`: a note on a page, or a passage of a page, of the revision the writer saw.
pub fn comment(tx: &mut dyn Tx, user: &User, id: &str, input: CommentIn) -> MiniResult<Value> {
    let review = load(tx, user, id)?;
    let keyed_id = input.request_id.as_deref().map(|r| {
        request_comment_id(&review, user, r).ok_or_else(|| MiniError::invalid("Provide a stable request ID for this comment."))
    }).transpose()?;
    let rev = tx
        .dr_revisions(&review.id)?
        .into_iter()
        .find(|r| r.revision == input.revision)
        .ok_or_else(|| MiniError::invalid("That revision does not exist."))?;
    if input.content_hash != rev.sha256 {
        return Err(conflict("version_mismatch", "That content hash is not the one recorded for this revision.", json!({"revision": rev.revision})));
    }
    let content = revision_content(tx, &rev)?.ok_or_else(|| {
        conflict("revision_unavailable", "This revision is no longer shared, so it cannot take new comments.", json!({"revision": rev.revision}))
    })?;
    if input.page < 1 || input.page > rev.page_count {
        return Err(MiniError::invalid(format!("page must be between 1 and {}.", rev.page_count)));
    }
    let texts = page_texts(&content);
    let page_text = texts.get(input.page as usize - 1).cloned().unwrap_or_default();
    let body = clean_body(&input.body)?;
    let quote = input.quote.as_deref().map(norm).filter(|q| !q.is_empty());
    let (mut prefix, mut suffix) = (None, None);
    if let Some(q) = &quote {
        if page_text.is_empty() {
            return Err(typed_invalid("no_text_layer", "This page has no text layer, so a passage cannot be marked. Comment on the page instead."));
        }
        if q.chars().count() > MAX_QUOTE_CHARS {
            return Err(MiniError::invalid(format!("A quoted passage is at most {MAX_QUOTE_CHARS} characters.")));
        }
        if !page_text.contains(q.as_str()) {
            return Err(typed_invalid("quote_not_on_page", "That passage is not on this page of this revision."));
        }
        // Context is kept only when it really surrounds the passage here; it is a tie-breaker, never required.
        let cut = |s: &Option<String>| s.as_deref().filter(|s| !s.trim().is_empty()).map(|s| s.chars().take(MAX_CONTEXT_CHARS).collect::<String>());
        let (p, s) = (cut(&input.prefix), cut(&input.suffix));
        if page_text.contains(&norm(&format!("{}{}{}", p.as_deref().unwrap_or(""), q, s.as_deref().unwrap_or("")))) {
            (prefix, suffix) = (p, s);
        }
    }
    refuse_secrets(&[("body".into(), body.as_str())])?;
    let c = DocComment {
        id: keyed_id.clone().unwrap_or_else(|| new_id("drc")),
        review_id: review.id.clone(),
        revision: rev.revision,
        content_hash: rev.sha256.clone(),
        page: input.page,
        quote,
        prefix,
        suffix,
        page_text_hash: rev.page_hashes.get(input.page as usize - 1).cloned().unwrap_or_default(),
        body,
        parent_id: None,
        author_id: user.id.clone(),
        created_at: now_ms(),
    };
    let saved = match keyed_id {
        Some(id) => tx.dr_comment(&id)?,
        None => None,
    };
    let (c, created) = if let Some(saved) = saved {
        if saved.review_id != c.review_id || saved.author_id != c.author_id || saved.parent_id.is_some()
            || saved.revision != c.revision || saved.content_hash != c.content_hash || saved.page != c.page
            || saved.quote != c.quote || saved.prefix != c.prefix || saved.suffix != c.suffix || saved.body != c.body
        {
            return Err(conflict("comment_request_conflict", "This request ID already identifies a different review comment.", json!({})));
        }
        (saved, false)
    } else {
        tx.dr_insert_comment(&c)?;
        audit(
            tx,
            Some(&review.org_id),
            Some(user),
            "document_review.comment",
            "document_review",
            &review.id,
            json!({"comment": c.id, "revision": c.revision, "page": c.page, "passage": c.quote.is_some()}),
        )?;
        (c, true)
    };
    let latest = tx.dr_revisions(&review.id)?.last().cloned().unwrap_or(rev);
    let latest_text = if latest.revision == c.revision { None } else { revision_content(tx, &latest)?.as_ref().map(page_texts) };
    let mut result = json!({"comment": comment_json(tx, &review, &c, &latest, latest_text.as_deref(), &[])?});
    if let Some(request) = input.request_id {
        result["requestId"] = json!(request);
        result["created"] = json!(created);
    }
    Ok(result)
}

/// Private confirmation of a reply to one exact thread, without its contents.
pub fn read_reply_request(tx: &mut dyn Tx, user: &User, id: &str, request: &str) -> MiniResult<Value> {
    let review = load(tx, user, id)?;
    let missing = || MiniError::not_found("Review reply request not found.");
    let id = request_reply_id(&review, user, request).ok_or_else(missing)?;
    let saved = tx.dr_comment(&id)?
        .filter(|r| r.review_id == review.id && r.author_id == user.id && r.parent_id.is_some())
        .ok_or_else(missing)?;
    Ok(json!({"requestId": request, "replyId": saved.id, "commentId": saved.parent_id,
        "revision": saved.revision, "contentHash": saved.content_hash, "page": saved.page}))
}

/// `POST /document-reviews/{id}/comments/{c}/replies`: answer a note. The reply cites the note's revision and passage.
pub fn reply(tx: &mut dyn Tx, user: &User, id: &str, comment_id: &str, input: ReplyIn) -> MiniResult<Value> {
    let review = load(tx, user, id)?;
    let parent = tx
        .dr_comment(comment_id)?
        .filter(|c| c.review_id == review.id && c.parent_id.is_none())
        .ok_or_else(|| MiniError::not_found("Comment not found."))?;
    let body = clean_body(&input.body)?;
    refuse_secrets(&[("body".into(), body.as_str())])?;
    let key = input.request_id.as_deref().map(|request| {
        request_reply_id(&review, user, request).ok_or_else(|| MiniError::invalid("Provide a stable request ID for this reply."))
    }).transpose()?;
    let saved = match key.as_deref() {
        Some(id) => tx.dr_comment(id)?,
        None => None,
    };
    let (reply, created) = if let Some(saved) = saved {
        if saved.review_id != review.id || saved.author_id != user.id
            || saved.parent_id.as_deref() != Some(parent.id.as_str()) || saved.body != body
        {
            return Err(conflict("reply_request_conflict", "This request ID already identifies a different review reply.", json!({})));
        }
        (saved, false)
    } else {
        let r = DocComment {
            id: key.unwrap_or_else(|| new_id("drc")),
            parent_id: Some(parent.id.clone()),
            body,
            author_id: user.id.clone(),
            created_at: now_ms(),
            ..parent.clone()
        };
        tx.dr_insert_comment(&r)?;
        audit(
            tx,
            Some(&review.org_id),
            Some(user),
            "document_review.reply",
            "document_review",
            &review.id,
            json!({"comment": parent.id, "reply": r.id, "revision": r.revision}),
        )?;
        (r, true)
    };
    let mut result = json!({"reply": reply_json(tx, &review, &reply)?});
    if let Some(request) = input.request_id {
        result["requestId"] = json!(request);
        result["created"] = json!(created);
    }
    Ok(result)
}

// ------------------------------------------------------------------------------------------------ reads

fn revision_json(tx: &mut dyn Tx, rev: &DocRevision, readable: bool) -> MiniResult<Value> {
    Ok(json!({
        "revision": rev.revision, "fileName": rev.file_name, "sha256": rev.sha256, "bytes": rev.bytes, "pages": rev.page_count,
        "textPages": rev.page_hashes.iter().filter(|h| !h.is_empty()).count(), "snapshotId": rev.snapshot_id, "readable": readable,
        "createdBy": person(tx, &rev.created_by)?, "createdAt": rev.created_at,
    }))
}

fn cites(review: &DocReview, c: &DocComment) -> Value {
    json!({
        "revision": c.revision, "contentHash": c.content_hash, "page": c.page, "quote": c.quote,
        "text": citation_text(&review.title, c.revision, c.page, c.quote.as_deref()),
    })
}

/// What a client needs to open Reader at a note: the review, the revision, the page and the passage. No file path.
fn reference(review: &DocReview, c: &DocComment) -> Value {
    json!({"reviewId": review.id, "revision": c.revision, "page": c.page, "quote": c.quote, "commentId": c.parent_id.as_deref().unwrap_or(&c.id)})
}

fn reply_json(tx: &mut dyn Tx, review: &DocReview, r: &DocComment) -> MiniResult<Value> {
    Ok(json!({"id": r.id, "body": r.body, "author": person(tx, &r.author_id)?, "createdAt": r.created_at, "cites": cites(review, r)}))
}

fn comment_json(
    tx: &mut dyn Tx,
    review: &DocReview,
    c: &DocComment,
    latest: &DocRevision,
    latest_text: Option<&[String]>,
    replies: &[DocComment],
) -> MiniResult<Value> {
    let mut out_replies = Vec::new();
    for r in replies {
        out_replies.push(reply_json(tx, review, r)?);
    }
    let latest_text = if c.revision == latest.revision { None } else { latest_text };
    Ok(json!({
        "id": c.id, "revision": c.revision, "contentHash": c.content_hash,
        "anchor": {"kind": if c.quote.is_some() { "passage" } else { "page" }, "page": c.page, "quote": c.quote, "prefix": c.prefix, "suffix": c.suffix},
        "body": c.body, "author": person(tx, &c.author_id)?, "createdAt": c.created_at,
        "outdated": c.revision != latest.revision,
        "onLatest": on_latest(c, latest, latest_text),
        "cites": cites(review, c),
        "reference": reference(review, c),
        "replies": out_replies,
    }))
}

/// `GET /document-reviews/{id}`: the review, every revision (metadata) and every note with where it stands now.
pub fn view(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let review = load(tx, user, id)?;
    let revisions = tx.dr_revisions(&review.id)?;
    let latest = revisions.last().cloned().ok_or_else(|| MiniError::internal("document review without a revision"))?;
    let mut revs = Vec::new();
    let mut latest_text = None;
    for r in &revisions {
        let content = revision_content(tx, r)?;
        if r.revision == latest.revision {
            latest_text = content.as_ref().map(page_texts);
        }
        revs.push(revision_json(tx, r, content.is_some())?);
    }
    let comments = tx.dr_comments(&review.id)?;
    let mut out = Vec::new();
    for c in comments.iter().filter(|c| c.parent_id.is_none()) {
        let replies: Vec<DocComment> = comments.iter().filter(|r| r.parent_id.as_deref() == Some(c.id.as_str())).cloned().collect();
        out.push(comment_json(tx, &review, c, &latest, latest_text.as_deref(), &replies)?);
    }
    let can_revise = can_revise(tx, user, &review)?;
    Ok(json!({
        "review": {
            "id": review.id, "title": review.title, "orgId": review.org_id, "workspaceId": review.workspace_id, "projectId": review.project_id,
            "createdBy": person(tx, &review.created_by)?, "createdAt": review.created_at, "latestRevision": latest.revision, "canRevise": can_revise,
        },
        "revisions": revs,
        "comments": out,
        "commentReceipts": 1,
        "replyReceipts": 1,
    }))
}

/// `GET /document-reviews/{id}/revisions/{n}[?pdf=1]`: one revision's page text (the accessible fallback when Reader is
/// missing or a passage cannot be selected) and, when asked for, its bytes for Reader to draw.
pub fn revision(tx: &mut dyn Tx, user: &User, id: &str, n: i64, with_pdf: bool) -> MiniResult<Value> {
    let review = load(tx, user, id)?;
    let rev = tx.dr_revisions(&review.id)?.into_iter().find(|r| r.revision == n).ok_or_else(|| MiniError::not_found("Revision not found."))?;
    let content = revision_content(tx, &rev)?.ok_or_else(|| {
        conflict("revision_unavailable", "This revision is no longer shared. Its notes are still listed in the review.", json!({"revision": n}))
    })?;
    let pages: Vec<Value> = content["pages"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|p| {
                    let text = p["text"].as_str().unwrap_or("");
                    json!({"page": p["page"], "text": text, "hasText": !norm(text).is_empty()})
                })
                .collect()
        })
        .unwrap_or_default();
    let text_layer = pages.iter().any(|p| p["hasText"] == true);
    let mut out = json!({
        "review": {"id": review.id, "title": review.title, "projectId": review.project_id},
        "revision": revision_json(tx, &rev, true)?,
        "textLayer": text_layer,
        "pages": pages,
    });
    if with_pdf {
        out["pdf"] = content["pdf"].clone();
    }
    Ok(out)
}

/// `GET /projects/{p}/document-reviews`: the project's reviews, newest first, with how many notes point at an older copy.
pub fn list(tx: &mut dyn Tx, user: &User, project_id: &str) -> MiniResult<Value> {
    let project = tx.project_by_id(project_id)?.ok_or_else(|| MiniError::not_found("Project not found."))?;
    if !perm::can(tx, user, Perm::ViewProject, &Target::Project(project.id.clone()))? {
        return Err(MiniError::not_found("Project not found."));
    }
    let _ = find_org(tx, &project.org_id)?;
    let mut out = Vec::new();
    for r in tx.dr_reviews_for_project(&project.id)? {
        let latest = tx.dr_revisions(&r.id)?.last().map(|x| x.revision).unwrap_or(0);
        let notes: Vec<DocComment> = tx.dr_comments(&r.id)?.into_iter().filter(|c| c.parent_id.is_none()).collect();
        out.push(json!({
            "id": r.id, "title": r.title, "createdBy": person(tx, &r.created_by)?, "createdAt": r.created_at, "latestRevision": latest,
            "comments": notes.len(), "onOlderRevisions": notes.iter().filter(|c| c.revision != latest).count(),
        }));
    }
    Ok(json!({"reviews": out}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rev(n: i64, pages: &[&str]) -> DocRevision {
        DocRevision {
            review_id: "r".into(),
            revision: n,
            snapshot_id: "s".into(),
            file_name: "a.pdf".into(),
            sha256: "h".into(),
            bytes: 1,
            page_count: pages.len() as i64,
            page_hashes: pages.iter().map(|t| page_hash(t)).collect(),
            created_by: "u".into(),
            created_at: 0,
        }
    }
    fn note(revision: i64, page: i64, quote: Option<&str>, page_text: &str) -> DocComment {
        DocComment {
            id: "c".into(),
            review_id: "r".into(),
            revision,
            content_hash: "h".into(),
            page,
            quote: quote.map(String::from),
            prefix: None,
            suffix: None,
            page_text_hash: page_hash(page_text),
            body: "b".into(),
            parent_id: None,
            author_id: "u".into(),
            created_at: 0,
        }
    }
    fn texts(p: &[&str]) -> Vec<String> {
        p.iter().map(|t| norm(t)).collect()
    }

    #[test]
    fn a_passage_on_an_older_revision_is_reported_not_moved() {
        let v2 = ["Intro", "Results  table\nthree", "Method one"];
        let latest = rev(2, &v2);
        let t = texts(&v2);
        let same = on_latest(&note(1, 2, Some("table three"), "x"), &latest, Some(&t));
        assert_eq!((same["state"].as_str(), same["pages"].clone()), (Some("same_page"), json!([2])));
        let moved = on_latest(&note(1, 1, Some("Method one"), "x"), &latest, Some(&t));
        assert_eq!((moved["state"].as_str(), moved["pages"].clone()), (Some("moved"), json!([3])));
        let gone = on_latest(&note(1, 4, Some("Appendix"), "x"), &latest, Some(&t));
        assert_eq!(gone["state"], "not_found");
        assert_eq!(on_latest(&note(2, 1, Some("Intro"), "Intro"), &latest, Some(&t))["state"], "current");
    }

    #[test]
    fn a_page_note_follows_the_page_text_and_a_textless_page_cannot_be_told() {
        let latest = rev(2, &["B page", "A page"]);
        let moved = on_latest(&note(1, 1, None, "A  page"), &latest, None);
        assert_eq!((moved["state"].as_str(), moved["pages"].clone()), (Some("moved"), json!([2])));
        let scan = on_latest(&note(1, 1, None, ""), &rev(2, &["", ""]), None);
        assert_eq!((scan["state"].as_str(), scan["reason"].as_str()), (Some("unknown"), Some("no_text_layer")));
        let dead = on_latest(&note(1, 1, Some("A"), "A"), &latest, None);
        assert_eq!(dead["reason"], "revision_unavailable");
    }

    #[test]
    fn context_picks_the_place_a_repeated_phrase_was_taken_from() {
        let pages = texts(&["see the table below", "the table above shows"]);
        assert_eq!(find_passage(&pages, "the table", None, None), vec![1, 2]);
        assert_eq!(find_passage(&pages, "the table", None, Some(" above")), vec![2]);
    }

    #[test]
    fn a_file_name_never_carries_a_path() {
        assert!(clean_file_name("/Users/me/secret/plan.pdf").is_err());
        assert!(clean_file_name("C:\\docs\\plan.pdf").is_err());
        assert!(clean_file_name("plan.txt").is_err());
        assert_eq!(clean_file_name(" plan v2.pdf ").unwrap(), "plan v2.pdf");
    }

    #[test]
    fn a_citation_names_the_revision_and_passage() {
        assert_eq!(citation_text("Spec", 1, 3, Some("exact words")), "[Spec, rev 1, p. 3] “exact words”");
        assert_eq!(citation_text("Spec", 2, 1, None), "[Spec, rev 2, p. 1]");
    }
}
