//! The exact user-to-user offer for one task review. It is not an approval or a permission grant.

use crate::model::MemberScope;
use mini_contract::MiniResult;

#[derive(Clone, Copy)]
pub enum CoverageScope<'a> {
    Org(&'a str),
    Workspace(&'a str),
    Project(&'a str),
    All,
}

impl<'a> CoverageScope<'a> {
    pub fn member(scope: MemberScope, id: &'a str) -> Self {
        match scope {
            MemberScope::Workspace => Self::Workspace(id),
            MemberScope::Project => Self::Project(id),
        }
    }
}

pub struct ReviewCoverage {
    pub id: String,
    pub task_id: String,
    pub from_user: String,
    pub to_user: String,
    pub request_id: String,
    pub workflow_revision: String,
    pub offered_task_revision: String,
    pub offered_at: i64,
    pub expires_at: i64,
    pub status: String,
    pub accepted_task_revision: Option<String>,
}

pub trait ReviewCoverageTx {
    fn insert_review_coverage(&mut self, row: &ReviewCoverage) -> MiniResult<()>;
    fn review_coverage_by_request(&mut self, task: &str, from: &str, request: &str) -> MiniResult<Option<ReviewCoverage>>;
    fn review_coverage_by_id(&mut self, task: &str, id: &str) -> MiniResult<Option<ReviewCoverage>>;
    fn reconcile_review_coverage_access(&mut self, scope: CoverageScope<'_>, user: &str) -> MiniResult<()>;
    fn finish_review_coverage(&mut self, task: &str, id: &str, status: &str, now: i64) -> MiniResult<bool>;
    fn open_review_coverage(&mut self, task: &str, workflow: &str, now: i64) -> MiniResult<Option<ReviewCoverage>>;
    fn latest_accepted_review_coverage(&mut self, task: &str, workflow: &str) -> MiniResult<Option<ReviewCoverage>>;
    fn accept_review_coverage(&mut self, task: &str, offer: &str, revision: &str, now: i64) -> MiniResult<bool>;
    fn complete_review_coverage(&mut self, task: &str, id: &str) -> MiniResult<bool>;
}
