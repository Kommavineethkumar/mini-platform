//! Storage rows for a recurring project check's publications and for who saw a project update (Prompt 34). The SQLite
//! implementation lives in `sqlite/p34_check_digest.rs`; `Tx` has this trait as a supertrait.

use mini_contract::MiniResult;

/// One digest a recurring check published to a project: at most one per `(project, check key, period)`, so a check that
/// wakes twice, retries after a lost answer, or runs on two of the owner's devices publishes its period once.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckPublication {
    pub project_id: String,
    pub check_key: String,
    pub period: String,
    pub update_id: String,
    pub author_id: String,
    pub created_at: i64,
}

/// The first time someone other than its author opened a project update.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdateView {
    pub update_id: String,
    pub user_id: String,
    pub seen_at: i64,
}

pub trait CheckDigestTx {
    fn check_publication(&mut self, project: &str, check_key: &str, period: &str) -> MiniResult<Option<CheckPublication>>;
    fn check_publication_insert(&mut self, p: &CheckPublication) -> MiniResult<()>;
    /// Whether a project update is a recurring check's digest (kept out of the project's health and latest check-in).
    fn is_check_digest(&mut self, update_id: &str) -> MiniResult<bool>;
    /// Records the first view; `false` when this person had already been recorded.
    fn update_view_put(&mut self, update_id: &str, user_id: &str, at: i64) -> MiniResult<bool>;
    /// Who saw an update, earliest first.
    fn update_views(&mut self, update_id: &str) -> MiniResult<Vec<UpdateView>>;
}
