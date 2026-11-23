//! Storage rows and repository methods for the organisation knowledge index. The SQLite implementation lives in
//! `sqlite/knowledge.rs`; `Tx` has this trait as a supertrait so services reach it through `&mut dyn Tx`.
//!
//! The git repository is the source of truth; these tables only hold what the indexer read from it, so every row can
//! be thrown away and rebuilt. Every method takes the organisation and touches only that organisation's rows.

use crate::model::MemberScope;
use mini_contract::MiniResult;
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

pub trait KnowledgeTx {
    fn kn_repo(&mut self, org_id: &str) -> MiniResult<Option<KnRepo>>;
    fn kn_put_repo(&mut self, r: &KnRepo) -> MiniResult<()>;
    /// The repo row and every index row of the org.
    fn kn_delete_repo(&mut self, org_id: &str) -> MiniResult<()>;
    fn kn_connected_orgs(&mut self) -> MiniResult<Vec<String>>;
    fn kn_replace_folders(&mut self, org_id: &str, rows: &[KnFolder]) -> MiniResult<()>;
    fn kn_folders(&mut self, org_id: &str) -> MiniResult<Vec<KnFolder>>;
    fn kn_upsert_entry(&mut self, e: &KnEntry) -> MiniResult<()>;
    fn kn_delete_entry(&mut self, org_id: &str, path: &str) -> MiniResult<()>;
    fn kn_entry(&mut self, org_id: &str, path: &str) -> MiniResult<Option<KnEntry>>;
    /// The entries directly in `folder`, in title order.
    fn kn_entries_in(&mut self, org_id: &str, folder: &str) -> MiniResult<Vec<KnEntryHead>>;
    /// The path of every entry of the org, in path order, whatever folder it is in.
    fn kn_entry_paths(&mut self, org_id: &str) -> MiniResult<Vec<String>>;
    /// Full-text search over the entries in `folders` (exact folder paths). `fts` is an FTS5 query the caller built;
    /// text that is not a valid query is refused as invalid input.
    fn kn_search(&mut self, org_id: &str, folders: &[String], fts: &str, limit: i64) -> MiniResult<Vec<KnHit>>;
    /// Records why a path was not indexed; `None` removes the record.
    fn kn_set_skipped(&mut self, org_id: &str, path: &str, reason: Option<&str>) -> MiniResult<()>;
    /// Up to `limit` skipped `(path, reason)` pairs, and how many there are in all.
    fn kn_skipped(&mut self, org_id: &str, limit: i64) -> MiniResult<(Vec<(String, String)>, i64)>;
    /// `(entries, folders)`.
    fn kn_counts(&mut self, org_id: &str) -> MiniResult<(i64, i64)>;
    /// The user's workspace and project memberships inside the org, as `(scope, id, role)`.
    fn kn_scope_roles(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<(MemberScope, String, String)>>;
}
