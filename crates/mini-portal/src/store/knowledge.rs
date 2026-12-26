//! Storage rows and repository methods for the organisation knowledge index. The SQLite implementation lives in
//! `sqlite/knowledge.rs`; `Tx` has this trait as a supertrait so services reach it through `&mut Tx<'_>`.
//!
//! The git repository is the source of truth; these tables only hold what the indexer read from it, so every row can
//! be thrown away and rebuilt. Every method takes the organisation and touches only that organisation's rows.

use serde_json::Value;

/// The connection of one organisation to its repository, and how far the index has got.
#[derive(Debug, Clone, PartialEq)]
pub struct KnRepo {
    pub org_id: String,
    pub config: Value,
    pub indexed_commit: Option<String>,
    pub folders_digest: Option<String>,
    pub last_sync_at: Option<i64>,
    pub last_error: Option<String>,
    pub last_error_at: Option<i64>,
    pub unreachable_since: Option<i64>,
    pub updated_by: String,
    pub updated_at: i64,
}

/// One folder of the repository with the rules that apply to it.
#[derive(Debug, Clone, PartialEq)]
pub struct KnFolder {
    pub org_id: String,
    pub path: String,
    pub scope_kind: String,
    pub scope_id: Option<String>,
    pub ws_id: Option<String>,
    pub rules: Value,
    pub rules_from: String,
    pub fault: Option<String>,
    pub commit_id: String,
}

/// What a list or a search result shows of an entry: everything but the body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnEntryHead {
    pub path: String,
    pub folder: String,
    pub title: String,
    pub kind: String,
    pub share: Option<String>,
    pub pin: Option<String>,
    pub url: Option<String>,
    pub commit_id: String,
    pub author: String,
    pub updated_at: i64,
}

/// One indexed entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnEntry {
    pub org_id: String,
    pub head: KnEntryHead,
    pub body: String,
}

/// A search result: the entry head and the passage of the body that matched.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnHit {
    pub head: KnEntryHead,
    pub snippet: String,
}
