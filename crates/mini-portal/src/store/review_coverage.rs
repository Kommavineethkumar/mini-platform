//! The exact user-to-user offer for one task review. It is not an approval or a permission grant.

use crate::model::MemberScope;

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
