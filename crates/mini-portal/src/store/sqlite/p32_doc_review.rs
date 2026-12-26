//! SQLite side of [`DocReviewTx`] (tables `doc_reviews`, `doc_review_revisions`, `doc_review_comments`; migration
//! `p32_document_reviews`). Revisions and comments are append-only: the triggers back up the service, which never
//! updates or deletes them.

use super::SqliteTx;
use crate::store::doc_review::{DocComment, DocReview, DocRevision};
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS doc_reviews(
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS doc_reviews_project ON doc_reviews(project_id, created_at);
CREATE TABLE IF NOT EXISTS doc_review_revisions(
  review_id TEXT NOT NULL REFERENCES doc_reviews(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL, snapshot_id TEXT NOT NULL, file_name TEXT NOT NULL,
  sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, page_count INTEGER NOT NULL, page_hashes_json TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(review_id, revision));
CREATE TABLE IF NOT EXISTS doc_review_comments(
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES doc_reviews(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL, content_hash TEXT NOT NULL, page INTEGER NOT NULL,
  quote TEXT NULL, prefix TEXT NULL, suffix TEXT NULL, page_text_hash TEXT NOT NULL,
  body TEXT NOT NULL, parent_id TEXT NULL, author_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  FOREIGN KEY(review_id, revision) REFERENCES doc_review_revisions(review_id, revision) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS doc_review_comments_review ON doc_review_comments(review_id, created_at);
CREATE TRIGGER IF NOT EXISTS doc_review_revisions_append_only BEFORE UPDATE ON doc_review_revisions
  BEGIN SELECT RAISE(ABORT, 'revision_immutable'); END;
CREATE TRIGGER IF NOT EXISTS doc_review_comments_append_only BEFORE UPDATE ON doc_review_comments
  BEGIN SELECT RAISE(ABORT, 'comment_immutable'); END;
"#;

const REVIEW_COLS: &str = "id, org_id, workspace_id, project_id, title, created_by, created_at";
const REV_COLS: &str = "review_id, revision, snapshot_id, file_name, sha256, bytes, page_count, page_hashes_json, created_by, created_at";
const COMMENT_COLS: &str =
    "id, review_id, revision, content_hash, page, quote, prefix, suffix, page_text_hash, body, parent_id, author_id, created_at";

fn review_row(r: &Row) -> rusqlite::Result<DocReview> {
    Ok(DocReview {
        id: r.get(0)?,
        org_id: r.get(1)?,
        workspace_id: r.get(2)?,
        project_id: r.get(3)?,
        title: r.get(4)?,
        created_by: r.get(5)?,
        created_at: r.get(6)?,
    })
}

fn rev_row(r: &Row) -> rusqlite::Result<DocRevision> {
    let hashes: String = r.get(7)?;
    Ok(DocRevision {
        review_id: r.get(0)?,
        revision: r.get(1)?,
        snapshot_id: r.get(2)?,
        file_name: r.get(3)?,
        sha256: r.get(4)?,
        bytes: r.get(5)?,
        page_count: r.get(6)?,
        page_hashes: serde_json::from_str(&hashes).unwrap_or_default(),
        created_by: r.get(8)?,
        created_at: r.get(9)?,
    })
}

fn comment_row(r: &Row) -> rusqlite::Result<DocComment> {
    Ok(DocComment {
        id: r.get(0)?,
        review_id: r.get(1)?,
        revision: r.get(2)?,
        content_hash: r.get(3)?,
        page: r.get(4)?,
        quote: r.get(5)?,
        prefix: r.get(6)?,
        suffix: r.get(7)?,
        page_text_hash: r.get(8)?,
        body: r.get(9)?,
        parent_id: r.get(10)?,
        author_id: r.get(11)?,
        created_at: r.get(12)?,
    })
}

impl SqliteTx<'_> {
    pub fn dr_insert_review(&mut self, r: &DocReview) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO doc_reviews({REVIEW_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7)"),
            params![r.id, r.org_id, r.workspace_id, r.project_id, r.title, r.created_by, r.created_at],
        )?;
        Ok(())
    }
    pub fn dr_review(&mut self, id: &str) -> MiniResult<Option<DocReview>> {
        self.one(&format!("SELECT {REVIEW_COLS} FROM doc_reviews WHERE id = ?1"), [id], review_row)
    }
    pub fn dr_reviews_for_project(&mut self, project_id: &str) -> MiniResult<Vec<DocReview>> {
        self.many(&format!("SELECT {REVIEW_COLS} FROM doc_reviews WHERE project_id = ?1 ORDER BY created_at DESC, id"), [project_id], review_row)
    }
    pub fn dr_insert_revision(&mut self, r: &DocRevision) -> MiniResult<()> {
        let hashes = serde_json::to_string(&r.page_hashes).unwrap_or_else(|_| "[]".into());
        self.exec(
            &format!("INSERT INTO doc_review_revisions({REV_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)"),
            params![r.review_id, r.revision, r.snapshot_id, r.file_name, r.sha256, r.bytes, r.page_count, hashes, r.created_by, r.created_at],
        )?;
        Ok(())
    }
    pub fn dr_revisions(&mut self, review_id: &str) -> MiniResult<Vec<DocRevision>> {
        self.many(&format!("SELECT {REV_COLS} FROM doc_review_revisions WHERE review_id = ?1 ORDER BY revision"), [review_id], rev_row)
    }
    pub fn dr_insert_comment(&mut self, c: &DocComment) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO doc_review_comments({COMMENT_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)"),
            params![
                c.id, c.review_id, c.revision, c.content_hash, c.page, c.quote, c.prefix, c.suffix, c.page_text_hash, c.body,
                c.parent_id, c.author_id, c.created_at
            ],
        )?;
        Ok(())
    }
    pub fn dr_comments(&mut self, review_id: &str) -> MiniResult<Vec<DocComment>> {
        self.many(&format!("SELECT {COMMENT_COLS} FROM doc_review_comments WHERE review_id = ?1 ORDER BY created_at, id"), [review_id], comment_row)
    }
    pub fn dr_comment(&mut self, id: &str) -> MiniResult<Option<DocComment>> {
        self.one(&format!("SELECT {COMMENT_COLS} FROM doc_review_comments WHERE id = ?1"), [id], comment_row)
    }
}
