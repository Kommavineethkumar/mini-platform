//! Storage rows and repository methods for reviewing a versioned PDF together (Prompt 32). The SQLite implementation
//! lives in `sqlite/p32_doc_review.rs`; `Tx` has this trait as a supertrait so services reach it through `&mut dyn Tx`.
//!
//! The PDF bytes and page text of each revision are an ordinary project snapshot (kind `document`); these rows only say
//! which snapshot is which revision of which review, and hold the comments, each tied to the revision it was written on.

use mini_contract::MiniResult;

/// One document under review in one project.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocReview {
    pub id: String,
    pub org_id: String,
    pub workspace_id: String,
    pub project_id: String,
    pub title: String,
    pub created_by: String,
    pub created_at: i64,
}

/// One uploaded copy of the document. Numbered from 1; never changed after it is written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocRevision {
    pub review_id: String,
    pub revision: i64,
    /// The `document` snapshot that carries the bytes and the page text.
    pub snapshot_id: String,
    /// A base name only (no folders), so nothing about the author's device travels with it.
    pub file_name: String,
    /// SHA-256 (hex) of the PDF bytes: the "content hash" a comment quotes.
    pub sha256: String,
    pub bytes: i64,
    pub page_count: i64,
    /// Per page, SHA-256 of its whitespace-collapsed text ("" for a page with no text layer).
    pub page_hashes: Vec<String>,
    pub created_by: String,
    pub created_at: i64,
}

/// A note on a page or passage of one revision, or a reply to one (which cites the same revision and passage).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocComment {
    pub id: String,
    pub review_id: String,
    pub revision: i64,
    /// The revision's `sha256` the writer quoted.
    pub content_hash: String,
    pub page: i64,
    pub quote: Option<String>,
    pub prefix: Option<String>,
    pub suffix: Option<String>,
    /// The anchored page's text hash in that revision, so a page note can be followed without text matching.
    pub page_text_hash: String,
    pub body: String,
    pub parent_id: Option<String>,
    pub author_id: String,
    pub created_at: i64,
}

pub trait DocReviewTx {
    fn dr_insert_review(&mut self, r: &DocReview) -> MiniResult<()>;
    fn dr_review(&mut self, id: &str) -> MiniResult<Option<DocReview>>;
    fn dr_reviews_for_project(&mut self, project_id: &str) -> MiniResult<Vec<DocReview>>;
    fn dr_insert_revision(&mut self, r: &DocRevision) -> MiniResult<()>;
    /// Oldest first.
    fn dr_revisions(&mut self, review_id: &str) -> MiniResult<Vec<DocRevision>>;
    fn dr_insert_comment(&mut self, c: &DocComment) -> MiniResult<()>;
    /// Oldest first.
    fn dr_comments(&mut self, review_id: &str) -> MiniResult<Vec<DocComment>>;
    fn dr_comment(&mut self, id: &str) -> MiniResult<Option<DocComment>>;
}
