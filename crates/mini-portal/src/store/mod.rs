//! Repository layer. Business logic talks to [`Tx`] only, so a Postgres backend can implement the
//! same trait later. SQL in the SQLite backend is kept portable (TEXT ids, INTEGER unix-ms, TEXT JSON).

pub mod doc_review;
pub mod knowledge;
pub mod check_digest;
pub mod escalation;
pub mod workspace_access;
pub mod project_access_request;
pub mod external_review;
pub mod review_coverage;
pub mod sqlite;
pub mod webhook_inbox;

use crate::events::EventHub;
use crate::model::*;
use crate::tasks::{Board, TaskComment, TaskRow};
use mini_contract::{ErrorCode, MiniError, MiniResult, ScopeKind};
use std::sync::Arc;

/// `(request id, state, decided-at, stored reason)` of a recent request with the same idempotency key.
pub type GatewayIdempotencyCandidate = (String, String, i64, Option<String>);

/// Creation identity without a copy of the template's name or contents.
pub struct TemplateCreation {
    pub closed: bool,
    pub template_id: Option<String>,
    pub created_at: i64,
}

/// Immutable result of one explicitly reviewed rollout promotion attempt.
pub struct RolloutPromotionOutcome {
    pub review: String,
    pub version: String,
    pub recorded: bool,
    pub decided_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlaybookRef {
    pub publisher_id: String,
    pub playbook_id: String,
    pub revision: i64,
    pub method_hash: String,
}

pub struct PlaybookSuccessor {
    pub reference: PlaybookRef,
    pub comparison: Option<serde_json::Value>,
}

#[derive(Debug, Clone)]
pub struct PlaybookRow {
    pub project_id: String,
    pub publisher_id: String,
    pub playbook_id: String,
    pub revision: i64,
    pub method_hash: String,
    pub title: String,
    pub method: serde_json::Value,
    pub published_at: i64,
    pub retired_at: Option<i64>,
}

pub struct PreparedPacket {
    pub id: String,
    pub project_id: String,
    pub packet_id: String,
    pub base_revision: i64,
    pub expires_at: i64,
    pub closed_at: Option<i64>,
}

pub struct PacketReservation {
    pub author_id: String,
    pub base_revision: i64,
    pub expires_at: i64,
    pub closed_at: Option<i64>,
}

pub struct PacketRevision {
    pub revision: i64,
    pub author_id: String,
    pub snapshot_id: String,
    pub published_at: i64,
    pub content_hash: String,
}

/// A portfolio: the projects a program lead coordinates, and who may look in as a limited viewer.
#[derive(Debug, Clone)]
pub struct PortfolioRow {
    pub id: String,
    pub org_id: String,
    pub name: String,
    pub lead_user_id: String,
    pub created_at: i64,
    pub project_ids: Vec<String>,
    pub viewer_ids: Vec<String>,
}

/// One commitment (`kind` is `milestone` or `task`) its owning project chose to share into a portfolio.
/// Withdrawing keeps the row (so a dependency on it can say "no longer visible").
#[derive(Debug, Clone)]
pub struct PortfolioShare {
    pub id: String,
    pub portfolio_id: String,
    pub project_id: String,
    pub kind: String,
    pub item_id: String,
    pub shared_by: String,
    pub shared_at: i64,
    pub withdrawn_at: Option<i64>,
}

/// A milestone or task in one project that depends on a shared commitment of another.
#[derive(Debug, Clone)]
pub struct PortfolioDependency {
    pub id: String,
    pub portfolio_id: String,
    pub share_id: String,
    pub dependent_kind: String,
    pub dependent_id: String,
    pub dependent_project_id: String,
    pub created_by: String,
    pub created_at: i64,
}

/// The lead's "reviewed" mark: what the portfolio looked like then (`snapshot`, JSON), so a later read can say what changed.
#[derive(Debug, Clone)]
pub struct PortfolioReview {
    pub id: String,
    pub portfolio_id: String,
    pub reviewed_by: String,
    pub reviewed_at: i64,
    pub snapshot: String,
}

/// SQL narrowing of an org's tasks ([`Tx::tasks_for_org_query`]). Every condition keeps at least the tasks the
/// caller's exact filter keeps (the caller still applies it): it only spares reading the rest.
#[derive(Debug, Default)]
pub struct OrgTaskQuery {
    /// `assignee = ?`.
    pub assignee: Option<String>,
    /// `assignee LIKE ?` (a prefix such as `bot:<owner>/%`).
    pub assignee_like: Option<String>,
    /// No address and no free-text agent.
    pub unassigned: bool,
    /// A bot, or a free-text agent.
    pub bots: bool,
    /// No address and this free-text agent.
    pub assignee_label: Option<String>,
    pub column: Option<String>,
    /// `Some(None)`: no milestone.
    pub milestone: Option<Option<String>>,
    /// Keyset: only the tasks after this `(created_at, id)` in `created_at DESC, id` order.
    pub after: Option<(i64, String)>,
    pub limit: Option<usize>,
}


/// Private metadata proving a single saved-presenter page share. No page content is kept here.
pub struct WalkthroughShareReceipt {
    pub started: i64,
    pub epoch: i64,
    pub revision: i64,
    pub step: i64,
    pub expires_at: i64,
}

/// One unit of work inside a database transaction. All methods are synchronous; [`Store`] runs them
/// on the blocking thread pool so the async runtime is never blocked.
pub trait Tx: escalation::EscalationTx + check_digest::CheckDigestTx + external_review::ExternalReviewTx + doc_review::DocReviewTx + knowledge::KnowledgeTx + review_coverage::ReviewCoverageTx + workspace_access::WorkspaceAccessTx + project_access_request::ProjectAccessTx + webhook_inbox::WebhookInboxTx {
    // users
    fn user_count(&mut self) -> MiniResult<i64>;
    fn insert_user(&mut self, u: &User, password_hash: &str) -> MiniResult<()>;
    fn user_by_id(&mut self, id: &str) -> MiniResult<Option<User>>;
    /// Returns the user and the password hash (PHC string).
    fn user_by_email(&mut self, email: &str) -> MiniResult<Option<(User, String)>>;
    fn set_operator(&mut self, user_id: &str, value: bool) -> MiniResult<()>;

    // Account recovery codes are scoped to one user and store only a verifier.
    fn recovery_put(&mut self, user_id: &str, hash: &str, expires_at: i64) -> MiniResult<()>;
    fn recovery_get(&mut self, user_id: &str) -> MiniResult<Option<(String, i64)>>;
    fn recovery_delete(&mut self, user_id: &str) -> MiniResult<()>;
    fn set_password_hash(&mut self, user_id: &str, hash: &str) -> MiniResult<()>;

    // operator setup code (hash only; at most one row)
    fn setup_code_put(
        &mut self,
        code_hash: &str,
        created_at: i64,
        expires_at: i64,
    ) -> MiniResult<()>;
    /// The pending code's hash and expiry.
    fn setup_code_get(&mut self) -> MiniResult<Option<(String, i64)>>;
    fn setup_code_delete(&mut self) -> MiniResult<()>;

    // tokens
    fn insert_token(&mut self, t: &TokenRow, token_hash: &str) -> MiniResult<()>;
    fn token_by_hash(&mut self, token_hash: &str) -> MiniResult<Option<TokenRow>>;
    fn touch_token(&mut self, id: &str, now: i64, expires_at: i64) -> MiniResult<()>;
    fn touch_device(&mut self, id: &str, now: i64) -> MiniResult<()>;
    fn delete_token(&mut self, id: &str) -> MiniResult<()>;
    fn delete_user_tokens(&mut self, user_id: &str) -> MiniResult<u64>;
    /// Deletes every token of `user_id` except `keep_id`; returns how many went.
    fn delete_user_tokens_except(&mut self, user_id: &str, keep_id: &str) -> MiniResult<u64>;
    fn delete_device_tokens(&mut self, device_id: &str) -> MiniResult<u64>;
    /// Deletes up to `limit` tokens that expired at or before `now`; returns how many went.
    fn delete_expired_tokens(&mut self, now: i64, limit: usize) -> MiniResult<u64>;
    /// Has any token expired at or before `now`?
    fn any_token_expired(&mut self, now: i64) -> MiniResult<bool>;

    // devices
    fn insert_device(&mut self, d: &Device) -> MiniResult<()>;
    fn device_by_id(&mut self, id: &str) -> MiniResult<Option<Device>>;
    fn update_device(&mut self, d: &Device) -> MiniResult<()>;
    fn devices_for_user(&mut self, user_id: &str) -> MiniResult<Vec<Device>>;
    /// Devices of every member (any status) of the org.
    fn devices_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Device>>;

    // orgs and members
    fn insert_org(&mut self, o: &Org) -> MiniResult<()>;
    fn org_by_id(&mut self, id: &str) -> MiniResult<Option<Org>>;
    fn org_by_slug(&mut self, slug: &str) -> MiniResult<Option<Org>>;
    fn update_org(&mut self, o: &Org) -> MiniResult<()>;
    /// A setting of the portal itself (`portal_settings`), such as the operator's default for bot sharing.
    fn portal_setting(&mut self, key: &str) -> MiniResult<Option<String>>;
    fn put_portal_setting(&mut self, key: &str, value: &str) -> MiniResult<()>;
    /// Staged rollouts of an org, newest first (`rollouts`; docs/design/staged-rollout.md).
    fn rollouts_in_org(&mut self, org_id: &str) -> MiniResult<Vec<Rollout>>;
    fn rollout_by_id(&mut self, id: &str) -> MiniResult<Option<Rollout>>;
    /// Every org's rollouts of one subject id (any kind), newest first.
    fn rollouts_of_subject(&mut self, subject_id: &str) -> MiniResult<Vec<Rollout>>;
    /// Inserts or replaces the whole rollout record.
    fn put_rollout(&mut self, r: &Rollout) -> MiniResult<()>;
    /// actor, reviewed binding, offered version, promotion time. Not part of public rollout history.
    fn rollout_promotion_receipt(&mut self, id: &str) -> MiniResult<Option<(String, String, String, i64)>>;
    fn insert_rollout_promotion_receipt(&mut self, id: &str, actor: &str, review: &str, version: &str, at: i64) -> MiniResult<()>;
    fn rollout_promotion_outcome(&mut self, rollout: &str, actor: &str, attempt: &str) -> MiniResult<Option<RolloutPromotionOutcome>>;
    fn insert_rollout_promotion_outcome(&mut self, rollout: &str, actor: &str, attempt: &str, outcome: &RolloutPromotionOutcome) -> MiniResult<()>;
    fn count_closed_rollout_promotion_attempts(&mut self, rollout: &str, actor: &str) -> MiniResult<i64>;
    fn all_orgs(&mut self) -> MiniResult<Vec<Org>>;
    fn orgs_for_user(&mut self, user_id: &str) -> MiniResult<Vec<(Org, OrgMember)>>;
    fn upsert_org_member(&mut self, m: &OrgMember) -> MiniResult<()>;
    fn org_member(&mut self, org_id: &str, user_id: &str) -> MiniResult<Option<OrgMember>>;
    /// Batch check which of `user_ids` are currently active members of `org_id` (avoids N+1 reads in mailbox/list).
    fn active_org_members_of(
        &mut self,
        org_id: &str,
        user_ids: &[&str],
    ) -> MiniResult<std::collections::HashSet<String>> {
        let mut active = std::collections::HashSet::with_capacity(user_ids.len());
        for &uid in user_ids {
            if self.org_member(org_id, uid)?.is_some_and(|m| m.status == MemberStatus::Active) {
                active.insert(uid.to_string());
            }
        }
        Ok(active)
    }
    fn org_members(&mut self, org_id: &str) -> MiniResult<Vec<(OrgMember, User)>>;
    /// A bounded, stable scan by user id. Callers must apply their own visibility filters.
    fn org_members_after(&mut self, org_id: &str, after: &str, limit: usize) -> MiniResult<Vec<(OrgMember, User)>>;
    /// Offboarding members whose time is at or before `now`, earliest first.
    fn offboarding_due(&mut self, now: i64) -> MiniResult<Vec<OrgMember>>;

    // workspaces and projects
    fn insert_workspace(&mut self, w: &Workspace) -> MiniResult<()>;
    fn workspace_by_id(&mut self, id: &str) -> MiniResult<Option<Workspace>>;
    fn workspaces_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Workspace>>;
    fn update_workspace(&mut self, w: &Workspace) -> MiniResult<()>;
    fn delete_workspace(&mut self, id: &str) -> MiniResult<()>;
    fn insert_project(&mut self, p: &Project) -> MiniResult<()>;
    fn project_by_id(&mut self, id: &str) -> MiniResult<Option<Project>>;
    fn projects_for_workspace(&mut self, ws_id: &str) -> MiniResult<Vec<Project>>;
    fn project_member_counts_for_workspace(
        &mut self,
        workspace_id: &str,
    ) -> MiniResult<Vec<(String, i64)>>;
    fn project_updates_for_workspace(
        &mut self,
        workspace_id: &str,
    ) -> MiniResult<Vec<ProjectUpdate>>;
    /// Edges from project tasks in this workspace, or just the given project, to same-org blockers.
    fn project_summary_dependency_edges(
        &mut self,
        workspace_id: &str,
        project_id: Option<&str>,
    ) -> MiniResult<Vec<(String, String)>>;
    fn update_project(&mut self, p: &Project) -> MiniResult<()>;
    fn delete_project(&mut self, id: &str) -> MiniResult<()>;
    fn milestones_for_workspace(&mut self, workspace_id: &str) -> MiniResult<Vec<Milestone>>;
    fn milestones_for_project(&mut self, project_id: &str) -> MiniResult<Vec<Milestone>>;
    fn milestone_by_id(&mut self, id: &str) -> MiniResult<Option<Milestone>>;
    fn insert_milestone(&mut self, milestone: &Milestone) -> MiniResult<()>;
    fn update_milestone(&mut self, milestone: &Milestone) -> MiniResult<()>;
    fn delete_milestone(&mut self, id: &str) -> MiniResult<()>;
    fn insert_task_dependency(
        &mut self,
        task_id: &str,
        depends_on_task_id: &str,
        created_by: &str,
        created_at: i64,
    ) -> MiniResult<()>;
    fn delete_task_dependency(&mut self, task_id: &str, depends_on_task_id: &str)
        -> MiniResult<()>;
    fn task_dependencies(&mut self, task_id: &str) -> MiniResult<Vec<(String, String)>>;
    /// The edges of every task in `task_ids`, by task, each task's in [`Tx::task_dependencies`] order.
    fn task_dependencies_for(&mut self, task_ids: &[&str]) -> MiniResult<Vec<(String, String)>>;
    fn task_dependency_edges(&mut self, org_id: &str) -> MiniResult<Vec<(String, String)>>;
    fn task_dependency_count(&mut self, task_id: &str) -> MiniResult<i64>;
    // portfolios: a lead's coordination view over several projects (`service::portfolio`)
    fn insert_portfolio(&mut self, p: &PortfolioRow) -> MiniResult<()>;
    fn portfolio_by_id(&mut self, id: &str) -> MiniResult<Option<PortfolioRow>>;
    /// Ids of the org's portfolios this user leads or is a listed viewer of, by name.
    fn portfolio_ids_for_user(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<String>>;
    fn insert_portfolio_share(&mut self, s: &PortfolioShare) -> MiniResult<()>;
    fn portfolio_share_by_id(&mut self, id: &str) -> MiniResult<Option<PortfolioShare>>;
    fn portfolio_share_by_item(
        &mut self,
        portfolio_id: &str,
        kind: &str,
        item_id: &str,
    ) -> MiniResult<Option<PortfolioShare>>;
    fn portfolio_shares(&mut self, portfolio_id: &str) -> MiniResult<Vec<PortfolioShare>>;
    fn set_portfolio_share_withdrawn(&mut self, id: &str, at: Option<i64>) -> MiniResult<()>;
    fn insert_portfolio_dependency(&mut self, d: &PortfolioDependency) -> MiniResult<()>;
    fn portfolio_dependencies(&mut self, portfolio_id: &str)
        -> MiniResult<Vec<PortfolioDependency>>;
    /// Every cross-project dependency in the org as `(dependent kind, dependent id, shared kind, shared id)`, across all portfolios.
    fn portfolio_dependency_edges(&mut self, org_id: &str)
        -> MiniResult<Vec<(String, String, String, String)>>;
    fn insert_portfolio_review(&mut self, r: &PortfolioReview) -> MiniResult<()>;
    fn latest_portfolio_review(&mut self, portfolio_id: &str)
        -> MiniResult<Option<PortfolioReview>>;
    fn insert_project_update(&mut self, update: &ProjectUpdate) -> MiniResult<()>;
    fn project_update_by_id(&mut self, id: &str) -> MiniResult<Option<ProjectUpdate>>;
    fn project_updates(&mut self, project_id: &str, limit: i64) -> MiniResult<Vec<ProjectUpdate>>;
    /// Absent operation, recorded then removed, or recorded with the exact current update ID.
    fn checkin_operation(&mut self, org: &str, project: &str, author: &str, operation: &str) -> MiniResult<Option<Option<String>>>;
    fn insert_checkin_operation(&mut self, update: &ProjectUpdate, operation: &str) -> MiniResult<()>;
    fn delete_project_update(&mut self, id: &str) -> MiniResult<()>;
    // Decision records (append-only versions on a "Decision" task, and the work reviewed under each; `service::decisions`).
    fn insert_decision_version(&mut self, v: &DecisionVersion) -> MiniResult<()>;
    /// Every version of the decision, oldest first.
    fn decision_versions(&mut self, task_id: &str) -> MiniResult<Vec<DecisionVersion>>;
    /// Moves a `suggested` version to `approved` or `declined`; false when it was not `suggested` (already decided).
    fn decide_decision_version(
        &mut self,
        task_id: &str,
        version: i64,
        status: DecisionStatus,
        by: &str,
        at: i64,
    ) -> MiniResult<bool>;
    /// False when the same work was already recorded under the same version.
    fn insert_decision_ref(&mut self, r: &DecisionRef) -> MiniResult<bool>;
    /// The decisions a piece of work was reviewed under, oldest first.
    fn decision_refs_for_work(&mut self, kind: DecisionLinkKind, id: &str) -> MiniResult<Vec<DecisionRef>>;
    /// The work reviewed under a decision, oldest first.
    fn decision_refs_for_decision(&mut self, task_id: &str) -> MiniResult<Vec<DecisionRef>>;
    fn scope_members(&mut self, scope: MemberScope, id: &str) -> MiniResult<Vec<ScopeMember>>;
    fn scope_member_role(
        &mut self,
        scope: MemberScope,
        id: &str,
        user_id: &str,
    ) -> MiniResult<Option<String>>;
    fn set_scope_member(
        &mut self,
        scope: MemberScope,
        id: &str,
        user_id: &str,
        role: &str,
    ) -> MiniResult<()>;
    fn clear_scope_members(&mut self, scope: MemberScope, id: &str) -> MiniResult<()>;
    /// Drops the user's workspace and project memberships inside the org.
    fn remove_user_from_org_scopes(&mut self, org_id: &str, user_id: &str) -> MiniResult<()>;

    // invites
    fn insert_invite(&mut self, i: &Invite, token_hash: &str) -> MiniResult<()>;
    fn invite_by_id(&mut self, id: &str) -> MiniResult<Option<Invite>>;
    fn invite_by_token_hash(&mut self, token_hash: &str) -> MiniResult<Option<Invite>>;
    fn invites_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Invite>>;
    fn update_invite(&mut self, i: &Invite) -> MiniResult<()>;

    // packages, versions, listings
    fn package_by_id(&mut self, id: &str) -> MiniResult<Option<Package>>;
    /// Package metadata and publisher names for the caller's scoped listings.
    fn catalog_packages(&mut self, ids: &[&str]) -> MiniResult<Vec<(Package, Option<String>)>>;
    fn versions_for_listings(&mut self, listing_ids: &[&str]) -> MiniResult<Vec<PackageVersion>>;
    fn insert_package(&mut self, p: &Package) -> MiniResult<()>;
    fn update_package(&mut self, p: &Package) -> MiniResult<()>;
    fn package_count(&mut self) -> MiniResult<i64>;
    fn insert_version(&mut self, v: &PackageVersion) -> MiniResult<()>;
    fn version(&mut self, package_id: &str, version: &str) -> MiniResult<Option<PackageVersion>>;
    fn versions(&mut self, package_id: &str) -> MiniResult<Vec<PackageVersion>>;
    /// Operator-wide block of one version: `Some((at, by))` blocks it, `None` lifts the block.
    fn set_version_block(
        &mut self,
        package_id: &str,
        version: &str,
        block: Option<(i64, &str)>,
    ) -> MiniResult<()>;
    fn version_count(&mut self) -> MiniResult<(i64, i64)>;
    fn insert_listing(&mut self, l: &Listing) -> MiniResult<()>;
    fn listing_by_id(&mut self, id: &str) -> MiniResult<Option<Listing>>;
    fn update_listing(&mut self, l: &Listing) -> MiniResult<()>;
    /// Filter by status and/or org (`org_id` column).
    fn listings(
        &mut self,
        status: Option<ListingStatus>,
        org_id: Option<&str>,
    ) -> MiniResult<Vec<Listing>>;
    fn listings_for_package(&mut self, package_id: &str) -> MiniResult<Vec<Listing>>;
    /// Approved listings in any of the given scopes. `(User, Some(uid))` matches user listings of uid.
    fn approved_listings_in(
        &mut self,
        scopes: &[(ScopeKind, Option<String>)],
    ) -> MiniResult<Vec<Listing>>;
    fn listings_for_scope(&mut self, kind: ScopeKind, scope_id: &str) -> MiniResult<Vec<Listing>>;

    // templates
    fn template_creation(&mut self, org: &str, actor: &str, operation: &str) -> MiniResult<Option<TemplateCreation>>;
    fn record_template_creation(&mut self, t: &Template, operation: &str) -> MiniResult<()>;
    fn close_template_creation(&mut self, org: &str, actor: &str, operation: &str, at: i64) -> MiniResult<()>;
    fn insert_template(&mut self, t: &Template) -> MiniResult<()>;
    fn template_by_id(&mut self, id: &str) -> MiniResult<Option<Template>>;
    fn update_template(&mut self, t: &Template) -> MiniResult<()>;
    fn delete_template(&mut self, id: &str) -> MiniResult<()>;
    fn templates_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Template>>;
    fn delete_templates_for_scope(&mut self, kind: ScopeKind, scope_id: &str) -> MiniResult<()>;

    // policies
    fn policies_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Policy>>;
    fn policy_draft(&mut self, org_id: &str, area: PolicyArea) -> MiniResult<Option<Policy>>;
    fn policy_published(&mut self, org_id: &str, area: PolicyArea) -> MiniResult<Option<Policy>>;
    fn insert_policy(&mut self, p: &Policy) -> MiniResult<()>;
    fn update_policy(&mut self, p: &Policy) -> MiniResult<()>;
    // policy impact previews (Prompt 57)
    fn insert_policy_preview(&mut self, p: &crate::policy_preview::PreviewRow) -> MiniResult<()>;
    fn policy_preview(&mut self, org_id: &str, id: &str) -> MiniResult<Option<crate::policy_preview::PreviewRow>>;

    // agent requests
    fn insert_agent_request(&mut self, r: &AgentRequest) -> MiniResult<()>;
    fn agent_request_by_id(&mut self, id: &str) -> MiniResult<Option<AgentRequest>>;
    fn update_agent_request(&mut self, r: &AgentRequest) -> MiniResult<()>;
    fn agent_requests_for_org(
        &mut self,
        org_id: &str,
        status: Option<AgentRequestStatus>,
    ) -> MiniResult<Vec<AgentRequest>>;

    // audit
    fn insert_audit(&mut self, a: &AuditRow) -> MiniResult<()>;
    fn audit(&mut self, q: &AuditQuery) -> MiniResult<Vec<AuditRow>>;
    fn reviewed_completion_at(&mut self, org: &str, actor: &str, task: &str, task_rev: &str, workflow_rev: &str) -> MiniResult<Option<i64>>;

    // Team board
    fn board_by_key(&mut self, key: &str) -> MiniResult<Option<Board>>;
    fn insert_board(&mut self, b: &Board) -> MiniResult<()>;
    fn update_board(&mut self, b: &Board) -> MiniResult<()>;
    fn tasks_for_board(&mut self, board_id: &str) -> MiniResult<Vec<TaskRow>>;
    /// Every task of the org, or only those assigned to `assignee`.
    fn tasks_for_org(&mut self, org_id: &str, assignee: Option<&Address>) -> MiniResult<Vec<TaskRow>>;
    /// An org's tasks narrowed in SQL by `q`, newest first (`created_at DESC, id`); `q.after` and `q.limit` page it.
    fn tasks_for_org_query(&mut self, org_id: &str, q: &OrgTaskQuery) -> MiniResult<Vec<TaskRow>>;
    /// `(task id, comment count)` for the given tasks (those with comments).
    fn task_comment_counts_for(&mut self, task_ids: &[&str]) -> MiniResult<Vec<(String, i64)>>;
    fn workshop_publication(&mut self, board: &str, author: &str, key: &str) -> MiniResult<Option<(String, String)>>;
    fn insert_workshop_publication(&mut self, board: &str, author: &str, key: &str, digest: &str, receipt: &str) -> MiniResult<()>;
    fn task_by_id(&mut self, id: &str) -> MiniResult<Option<TaskRow>>;
    /// The tasks among `ids` that exist, in no particular order.
    fn tasks_by_ids(&mut self, ids: &[&str]) -> MiniResult<Vec<TaskRow>>;
    fn tasks_for_workspace(&mut self, workspace_id: &str) -> MiniResult<Vec<TaskRow>>;
    fn tasks_for_project(&mut self, project_id: &str) -> MiniResult<Vec<TaskRow>>;
    fn insert_task(&mut self, t: &TaskRow) -> MiniResult<()>;
    /// Every field but the work ones: those move only through [`Tx::set_task_assignment`] and [`Tx::task_work_swap`].
    fn update_task(&mut self, t: &TaskRow) -> MiniResult<()>;
    /// A new assignee: who assigned it and the work it starts (or none), replacing any claim.
    fn set_task_assignment(&mut self, id: &str, assigned_by: Option<&Address>, assigned_via: bool, assigned_app: Option<&str>, work: Option<&TaskWork>) -> MiniResult<()>;
    /// Compare-and-set of a task's work: only while it is `from` and `fence` holds. False when it no longer was.
    fn task_work_swap(&mut self, id: &str, from: WorkState, fence: WorkFence<'_>, next: &TaskWork, at: i64) -> MiniResult<bool>;
    /// The text of the report waiting on `task_id`, when it is the one `run` and `hash` name (`task_held_reports`). Read only for
    /// the bot's owner (`tasks::work`): never part of a task, its events or its audit.
    fn held_report_text(&mut self, task_id: &str, run: &str, hash: &str) -> MiniResult<Option<String>>;
    fn put_held_report(&mut self, task_id: &str, run: &str, hash: &str, body: &str, at: i64) -> MiniResult<()>;
    fn delete_held_report(&mut self, task_id: &str) -> MiniResult<()>;
    /// Held reports older than `before`, oldest first, at most `limit`: `(task_id, run, hash)`.
    fn held_reports_before(&mut self, before: i64, limit: usize) -> MiniResult<Vec<(String, String, String)>>;
    /// A claim's sign of life: `claimed_at = at` while `host` holds the work (`claimed` or `running`). Not a move: nothing
    /// else changes, not even `updated_at`. False when `host` no longer holds it.
    fn task_work_renew(&mut self, id: &str, host: &str, at: i64) -> MiniResult<bool>;
    /// The org's tasks of `owner`'s bots with work that is not done, oldest first.
    fn work_for_owner(&mut self, org_id: &str, owner: &str) -> MiniResult<Vec<TaskRow>>;
    /// The dispatch pause of a work order (its root task), when it ever had one.
    fn dispatch_pause(&mut self, task_id: &str) -> MiniResult<Option<DispatchPause>>;
    /// Every work order of the org that was ever paused.
    fn dispatch_pauses_for_org(&mut self, org_id: &str) -> MiniResult<Vec<DispatchPause>>;
    /// Compare-and-set of a work order's pause: only while its revision is `expect` (0: it never had one). False when it moved.
    fn dispatch_pause_swap(&mut self, next: &DispatchPause, expect: i64) -> MiniResult<bool>;
    /// Gives tasks `creator` assigned to the free-text agent `label` the bot `address`; returns their ids.
    fn adopt_legacy_bot_tasks(&mut self, org_id: &str, creator: &str, label: &str, address: &Address) -> MiniResult<Vec<String>>;
    /// The bot's tasks take its registered name.
    fn rename_bot_tasks(&mut self, org_id: &str, address: &Address, name: &str) -> MiniResult<()>;
    // registered bots
    fn bot_members(&mut self, org_id: &str) -> MiniResult<Vec<BotMember>>;
    fn bot_member(&mut self, org_id: &str, address: &Address) -> MiniResult<Option<BotMember>>;
    /// Inserts or updates (keeping `created_at`).
    fn put_bot_member(&mut self, m: &BotMember) -> MiniResult<()>;
    fn delete_bot_member(&mut self, org_id: &str, address: &Address) -> MiniResult<bool>;
    /// Moves a task to `(column, position)` without touching its other fields.
    fn set_task_position(&mut self, id: &str, column: &str, position: i64) -> MiniResult<()>;
    /// Private fingerprint inputs for records a task removal detaches. Do not return them to clients.
    fn task_delete_links(&mut self, id: &str) -> MiniResult<Vec<(String, String)>>;
    fn delete_task(&mut self, id: &str) -> MiniResult<()>;
    fn discussion_meta(&mut self, comment: &str) -> MiniResult<serde_json::Value>;
    fn discussion_thread(&mut self, comment: &str, parent: &str) -> MiniResult<()>;
    fn discussion_react(&mut self, comment: &str, user: &str, emoji: &str) -> MiniResult<()>;
    /// Once per (comment or message, recipient): a second put is ignored.
    fn notification_put(&mut self, org: &str, about: NotificationAbout<'_>, recipient: &str, sender: &str, body: &str) -> MiniResult<()>;
    fn notifications(&mut self, org: &str, recipient: &str) -> MiniResult<Vec<serde_json::Value>>;
    fn notification_read(&mut self, org: &str, recipient: &str, id: &str) -> MiniResult<()>;
    fn assigned_plan_notice(&mut self, org: &str, recipient: &str, id: &str, kind: &str) -> MiniResult<Option<(String, String)>>;
    fn task_comments(&mut self, task_id: &str) -> MiniResult<Vec<TaskComment>>;
    fn insert_task_comment(&mut self, c: &TaskComment) -> MiniResult<()>;
    /// `(task id, comment count)` for the tasks of a board or else an org (else every task).
    fn task_comment_counts(
        &mut self,
        board_id: Option<&str>,
        org_id: Option<&str>,
    ) -> MiniResult<Vec<(String, i64)>>;

    /// Boards of an org, narrowed to a workspace (its own board and its projects') or one project.
    fn boards_in_scope(
        &mut self,
        org_id: &str,
        workspace_id: Option<&str>,
        project_id: Option<&str>,
    ) -> MiniResult<Vec<Board>>;

    // app configuration (per app, per level)
    fn app_config(
        &mut self,
        org_id: &str,
        app_id: &str,
        level: &str,
        scope_id: &str,
    ) -> MiniResult<Option<AppConfigRow>>;
    /// Inserts or replaces the row for `(org, app, level, scope)`.
    fn put_app_config(&mut self, row: &AppConfigRow) -> MiniResult<()>;
    fn delete_app_config(
        &mut self,
        org_id: &str,
        app_id: &str,
        level: &str,
        scope_id: &str,
    ) -> MiniResult<()>;
    /// Every row of one app in an org (all levels).
    fn app_configs_for_app(&mut self, org_id: &str, app_id: &str) -> MiniResult<Vec<AppConfigRow>>;
    /// Every row in an org (all apps and levels), for the App settings overview.
    fn app_configs_for_org(&mut self, org_id: &str) -> MiniResult<Vec<AppConfigRow>>;
    /// Drops the rows of a deleted workspace or project (all apps).
    fn delete_app_config_scope(&mut self, level: &str, scope_id: &str) -> MiniResult<()>;

    // team skills
    /// The latest live version of each live skill, name order.
    fn skills_latest(&mut self, org_id: &str) -> MiniResult<Vec<SkillRow>>;
    /// Live versions of one skill, newest first.
    fn skill_versions(&mut self, org_id: &str, name: &str) -> MiniResult<Vec<SkillRow>>;
    /// Highest version ever published under `name` (retracted rows count), `0` when none.
    fn skill_max_version(&mut self, org_id: &str, name: &str) -> MiniResult<i64>;
    fn insert_skill(&mut self, s: &SkillRow) -> MiniResult<()>;
    /// Marks every live version retracted; returns how many rows changed.
    fn retract_skill(&mut self, org_id: &str, name: &str, at: i64) -> MiniResult<u64>;
    fn skill_names(&mut self, org_id: &str) -> MiniResult<Vec<String>>;
    // workspace kits (versioned, org level)
    fn kits_latest(&mut self, org_id: &str) -> MiniResult<Vec<KitRow>>;
    fn kit_versions(&mut self, org_id: &str, name: &str) -> MiniResult<Vec<KitRow>>;
    fn kit_max_version(&mut self, org_id: &str, name: &str) -> MiniResult<i64>;
    fn insert_kit(&mut self, k: &KitRow) -> MiniResult<()>;
    fn retract_kit(&mut self, org_id: &str, name: &str, at: i64) -> MiniResult<u64>;
    fn kit_names(&mut self, org_id: &str) -> MiniResult<Vec<String>>;
    // joint runs (Prompt 58): who pays for one job shared by two teams
    fn joint_run(&mut self, org_id: &str, id: &str) -> MiniResult<Option<JointRunRow>>;
    fn joint_runs_for_org(&mut self, org_id: &str) -> MiniResult<Vec<JointRunRow>>;
    fn put_joint_run(&mut self, r: &JointRunRow) -> MiniResult<()>;
    // boundary releases (Prompt 52): one action that two teams must each authorise
    fn boundary_release(&mut self, id: &str) -> MiniResult<Option<BoundaryReleaseRow>>;
    /// Every release proposed on a work order, newest first.
    fn boundary_releases_for_work_order(&mut self, work_order_id: &str) -> MiniResult<Vec<BoundaryReleaseRow>>;
    fn put_boundary_release(&mut self, r: &BoundaryReleaseRow) -> MiniResult<()>;
    // evidence grants (Prompt 54): a frozen excerpt lent to one named run on a work order
    fn evidence_grant(&mut self, id: &str) -> MiniResult<Option<EvidenceGrantRow>>;
    /// Every grant made on a work order, newest first.
    fn evidence_grants_for_work_order(&mut self, work_order_id: &str) -> MiniResult<Vec<EvidenceGrantRow>>;
    fn put_evidence_grant(&mut self, r: &EvidenceGrantRow) -> MiniResult<()>;
    // deliverables (Prompt 55): the contract a work order is delivered against, every revision sent, and the verdicts
    /// The one deliverable of a work order, if a contract was ever proposed for it.
    fn deliverable_for_work_order(&mut self, work_order_id: &str) -> MiniResult<Option<DeliverableRow>>;
    fn put_deliverable(&mut self, r: &DeliverableRow) -> MiniResult<()>;
    fn scoped_skills_latest(&mut self, org_id: &str, scope_kind: &str, scope_id: &str) -> MiniResult<Vec<ScopedSkillRow>>;
    fn scoped_skill_versions(&mut self, org_id: &str, scope_kind: &str, scope_id: &str, name: &str) -> MiniResult<Vec<ScopedSkillRow>>;
    fn scoped_skill_max_version(&mut self, org_id: &str, scope_kind: &str, scope_id: &str, name: &str) -> MiniResult<i64>;
    fn insert_scoped_skill(&mut self, s: &ScopedSkillRow) -> MiniResult<()>;
    fn retract_scoped_skill(&mut self, org_id: &str, scope_kind: &str, scope_id: &str, name: &str, at: i64) -> MiniResult<u64>;

    // SIEM webhooks and delivery outbox
    fn webhooks_for_org(&mut self, org_id: &str) -> MiniResult<Vec<WebhookRow>>;
    fn webhook_by_id(&mut self, org_id: &str, id: &str) -> MiniResult<Option<WebhookRow>>;
    fn insert_webhook(&mut self, w: &WebhookRow) -> MiniResult<()>;
    fn update_webhook(&mut self, w: &WebhookRow) -> MiniResult<()>;
    fn delete_webhook(&mut self, org_id: &str, id: &str) -> MiniResult<u64>;
    fn insert_webhook_delivery(&mut self, d: &WebhookDeliveryRow) -> MiniResult<()>;
    fn webhook_deliveries(&mut self, org_id: &str, webhook_id: &str, limit: i64) -> MiniResult<Vec<WebhookDeliveryRow>>;
    fn pending_webhook_deliveries(&mut self, org_id: &str, limit: i64) -> MiniResult<Vec<WebhookDeliveryRow>>;
    fn update_webhook_delivery(&mut self, d: &WebhookDeliveryRow) -> MiniResult<u64>;

    // access reviews
    fn access_reviews_for_org(&mut self, org_id: &str) -> MiniResult<Vec<AccessReviewRow>>;
    fn access_review_by_id(&mut self, id: &str) -> MiniResult<Option<AccessReviewRow>>;
    fn insert_access_review(&mut self, r: &AccessReviewRow) -> MiniResult<()>;
    fn close_access_review(&mut self, id: &str, at: i64) -> MiniResult<()>;
    fn access_review_items(&mut self, review_id: &str) -> MiniResult<Vec<AccessReviewItemRow>>;
    fn insert_access_review_item(&mut self, i: &AccessReviewItemRow) -> MiniResult<()>;
    fn decide_access_review_item(&mut self, review_id: &str, user_id: &str, decision: &str, reviewer_id: &str, note: &str, at: i64) -> MiniResult<u64>;
    fn remove_scope_member(&mut self, scope: MemberScope, id: &str, user_id: &str) -> MiniResult<u64>;

    // access notices
    fn insert_access_notice(&mut self, n: &AccessNotice) -> MiniResult<()>;
    /// The person's notices, newest first (the latest 100).
    fn access_notices_for_user(&mut self, user_id: &str) -> MiniResult<Vec<AccessNotice>>;
    /// Drops one notice: the person was let back in, so it no longer explains anything.
    fn delete_access_notice(&mut self, id: &str) -> MiniResult<()>;

    // OIDC SSO
    fn org_sso(&mut self, org_id: &str) -> MiniResult<Option<SsoRow>>;
    fn upsert_org_sso(&mut self, row: &SsoRow) -> MiniResult<()>;
    fn user_identity(&mut self, org_id: &str, subject: &str) -> MiniResult<Option<UserIdentityRow>>;
    fn upsert_user_identity(&mut self, row: &UserIdentityRow) -> MiniResult<()>;

    // custom board templates
    fn board_templates(&mut self, org_id: &str) -> MiniResult<Vec<BoardTemplateRow>>;
    fn board_template(&mut self, id: &str) -> MiniResult<Option<BoardTemplateRow>>;
    fn insert_board_template(&mut self, t: &BoardTemplateRow) -> MiniResult<()>;
    fn delete_board_template(&mut self, id: &str) -> MiniResult<()>;

    // batched read fast paths
    fn scope_roles_for_user(&mut self, user_id: &str) -> MiniResult<Vec<(MemberScope, String, String)>>;
    fn task_edit_proposals(&mut self, org: &str, project: &str, task: &str, base: &str, now: i64) -> MiniResult<Vec<SnapshotRow>>;
    fn snapshots_for_project_search(&mut self, org_id: &str, project_id: &str) -> MiniResult<Vec<SnapshotRow>>;
    fn audit_day_counts(&mut self, org_id: &str, since: i64) -> MiniResult<Vec<(i64, i64)>>;

    // shared snapshots
    fn insert_playbook_revision(&mut self, row: &PlaybookRow) -> MiniResult<()>;
    fn playbook_revision(&mut self, project: &str, publisher: &str, id: &str, revision: i64) -> MiniResult<Option<PlaybookRow>>;
    fn live_playbook_revisions(&mut self, project: &str, title: &str, limit: usize, after: Option<(i64, &str, &str, i64)>) -> MiniResult<Vec<PlaybookRow>>;
    fn retired_playbook_revisions(&mut self, project: &str, publisher: &str, title: &str, limit: usize,
        after: Option<(i64, &str, i64)>) -> MiniResult<Vec<PlaybookRow>>;
    fn playbook_successor(&mut self, row: &PlaybookRow) -> MiniResult<Option<PlaybookSuccessor>>;
    fn delete_playbook_successor(&mut self, row: &PlaybookRow) -> MiniResult<()>;
    fn insert_playbook_successor(&mut self, row: &PlaybookRow, next: &PlaybookRef, comparison: &serde_json::Value) -> MiniResult<()>;
    fn retire_playbook_revision(&mut self, project: &str, publisher: &str, id: &str, revision: i64, at: i64) -> MiniResult<()>;

    fn insert_packet_revision(&mut self, project: &str, packet: &str, submission: &str, row: &PacketRevision) -> MiniResult<()>;
    #[cfg(feature = "agent-progress-checkpoints")]
    fn insert_agent_progress(&mut self, row: &crate::service::agent_progress::Checkpoint) -> MiniResult<()>;
    #[cfg(feature = "agent-progress-checkpoints")]
    fn agent_progress_by_id(&mut self, project: &str, id: &str) -> MiniResult<Option<crate::service::agent_progress::Checkpoint>>;
    #[cfg(feature = "agent-progress-checkpoints")]
    fn agent_progress_receipt(&mut self, project: &str, author: &str, key: &str) -> MiniResult<Option<crate::service::agent_progress::Checkpoint>>;
    #[cfg(feature = "agent-progress-checkpoints")]
    fn agent_progress_limit_at(&mut self, project: &str, author: &str, cutoff: i64, cap: usize) -> MiniResult<Option<i64>>;
    #[cfg(feature = "agent-progress-checkpoints")]
    fn any_agent_progress_expired(&mut self, cutoff: i64) -> MiniResult<bool>;
    #[cfg(feature = "agent-progress-checkpoints")]
    fn delete_expired_agent_progress(&mut self, cutoff: i64, limit: usize) -> MiniResult<u64>;
    #[cfg(feature = "agent-progress-checkpoints")]
    fn revoke_agent_progress(&mut self, project: &str, id: &str, at: i64) -> MiniResult<()>;

    fn insert_packet_correction(&mut self, row: &crate::service::research_packets::corrections::PacketCorrection) -> MiniResult<()>;
    fn packet_correction_by_request(&mut self, project: &str, packet: &str, requester: &str, request: &str)
        -> MiniResult<Option<crate::service::research_packets::corrections::PacketCorrection>>;
    fn packet_correction_by_id(&mut self, project: &str, packet: &str, id: &str)
        -> MiniResult<Option<crate::service::research_packets::corrections::PacketCorrection>>;
    fn packet_correction_response(&mut self, id: &str) -> MiniResult<Option<(String, i64)>>;
    fn insert_packet_correction_response(&mut self, id: &str, action: &str, at: i64) -> MiniResult<()>;
    fn packet_correction_follow_up(&mut self, id: &str) -> MiniResult<Option<(i64, String, i64)>>;
    fn packet_correction_follow_up_closure(&mut self, id: &str, attempt: &str) -> MiniResult<Option<(i64, String, i64)>>;
    fn packet_correction_follow_up_closure_count(&mut self, id: &str) -> MiniResult<i64>;
    fn insert_packet_correction_follow_up_closure(&mut self, id: &str, attempt: &str, revision: i64, snapshot: &str, at: i64) -> MiniResult<()>;
    fn insert_packet_correction_follow_up(&mut self, id: &str, revision: i64, snapshot: &str, at: i64) -> MiniResult<()>;
    fn packet_corrections(&mut self, project: &str, packet: &str, revision: i64, actor: &str)
        -> MiniResult<Vec<crate::service::research_packets::corrections::PacketCorrection>>;
    fn packet_revisions(&mut self, project: &str, packet: &str, before: i64, limit: usize) -> MiniResult<Vec<PacketRevision>>;
    fn packet_lineage(&mut self, project: &str, snapshot: &str) -> MiniResult<Option<(String, i64)>>;
    fn live_packet_lineages(&mut self, project: &str, now: i64) -> MiniResult<Vec<(String, String)>>;
    fn packet_snapshot_live(&mut self, project: &str, snapshot: &str, now: i64) -> MiniResult<bool>;
    fn packet_reservation(&mut self, project: &str, packet: &str, id: &str) -> MiniResult<Option<PacketReservation>>;
    fn packet_prepare_receipt(&mut self, actor: &str, key: &str) -> MiniResult<Option<PreparedPacket>>;
    fn reserve_packet_submission(&mut self, project: &str, packet: &str, id: &str, key: Option<&str>, row: &PacketReservation, now: i64) -> MiniResult<bool>;
    fn close_packet_reservation(&mut self, id: &str, now: i64) -> MiniResult<()>;
    fn delete_packet_reservation(&mut self, id: &str) -> MiniResult<()>;
    fn packet_submission(&mut self, project: &str, packet: &str, submission: &str) -> MiniResult<Option<PacketRevision>>;

    fn snapshot_payload_bytes(&mut self, org_id: &str) -> MiniResult<u64>;
    fn insert_snapshot(&mut self, s: &SnapshotRow) -> MiniResult<()>;
    fn snapshot_by_id(&mut self, id: &str) -> MiniResult<Option<SnapshotRow>>;
    /// Expiry and revocation metadata without loading the content.
    fn snapshot_lifecycle_dates(&mut self, id: &str) -> MiniResult<Option<(i64, Option<i64>)>>;
    fn snapshot_by_token_hash(&mut self, token_hash: &str) -> MiniResult<Option<SnapshotRow>>;
    /// Every snapshot of the org (any state), newest first.
    fn snapshots_for_org(&mut self, org_id: &str) -> MiniResult<Vec<SnapshotRow>>;
    /// Replaces an organisation page's title and content when it is live and still at revision `from`; returns false otherwise.
    /// No other kind of snapshot ever changes.
    #[allow(clippy::too_many_arguments)]
    fn update_page(&mut self, id: &str, from: i64, title: &str, content: &str, expires_at: i64, at: i64, by: &str) -> MiniResult<bool>;
    /// Marks a snapshot revoked; returns false when it already was.
    fn revoke_snapshot(&mut self, id: &str, at: i64, by: &str) -> MiniResult<bool>;
    /// Pins a snapshot to its project's home (`Some((at, by))`) or unpins it (`None`); returns false when there is no such row.
    fn set_snapshot_pin(&mut self, id: &str, pin: Option<(i64, &str)>) -> MiniResult<bool>;
    /// Hard-deletes snapshots that expired before `before`; returns how many.
    fn delete_expired_snapshots(&mut self, before: i64) -> MiniResult<u64>;
    /// Is there a snapshot [`Tx::delete_expired_snapshots`] would delete for the same `before`? Reads only.
    fn snapshots_expired_before(&mut self, before: i64) -> MiniResult<bool>;

    // cross-team work orders
    fn partner_order_draft(&mut self, org: &str, author: &str, request: &str) -> MiniResult<Option<crate::federation::partner_orders::Draft>>;
    fn insert_partner_order_draft(&mut self, row: &crate::federation::partner_orders::Draft) -> MiniResult<()>;
    fn partner_order_proposal(&mut self, org: &str, author: &str, request: &str) -> MiniResult<Option<crate::federation::partner_orders::ProposalReceipt>>;
    fn insert_partner_order_proposal(&mut self, receipt: &crate::federation::partner_orders::ProposalReceipt) -> MiniResult<()>;
    fn partner_order_proposal_by_message(&mut self, message: &str) -> MiniResult<Option<crate::federation::partner_orders::ProposalReceipt>>;
    fn record_partner_proposal_delivery(&mut self, message: &str, result: &str) -> MiniResult<()>;
    fn partner_proposal_acceptance(&mut self, message: &str) -> MiniResult<Option<(String, i64)>>;
    fn insert_partner_proposal_acceptance(&mut self, message: &str, digest: &str, at: i64) -> MiniResult<()>;
    fn partner_proposal_counter(&mut self, message: &str) -> MiniResult<Option<crate::federation::partner_orders::CounterRecord>>;
    fn insert_partner_proposal_counter(&mut self, message: &str, row: &crate::federation::partner_orders::CounterRecord) -> MiniResult<()>;
    fn partner_result_replacement(&mut self, message: &str, previous: &str)
        -> MiniResult<Option<crate::federation::partner_orders::result::Replacement>>;
    fn insert_partner_result_replacement(&mut self, message: &str, previous: &str, row: &crate::federation::partner_orders::result::Replacement)
        -> MiniResult<()>;
    fn partner_result_revision_approval(&mut self, message: &str, previous: &str) -> MiniResult<Option<(String, String, i64)>>;
    fn insert_partner_result_revision_approval(&mut self, message: &str, previous: &str, digest: &str, recipient: &str, at: i64) -> MiniResult<()>;
    fn publish_partner_result_replacement(&mut self, message: &str, previous: &str, at: i64) -> MiniResult<()>;
    fn partner_result_change_request(&mut self, message: &str) -> MiniResult<Option<(String, String, i64)>>;
    fn insert_partner_result_change_request(&mut self, message: &str, digest: &str, note: &str, at: i64) -> MiniResult<()>;
    fn partner_result_acceptance(&mut self, message: &str) -> MiniResult<Option<(String, i64)>>;
    fn insert_partner_result_acceptance(&mut self, message: &str, digest: &str, at: i64) -> MiniResult<()>;
    fn partner_proposal_result(&mut self, message: &str) -> MiniResult<Option<crate::federation::partner_orders::result::Attachment>>;
    fn insert_partner_proposal_result(&mut self, message: &str, row: &crate::federation::partner_orders::result::Attachment) -> MiniResult<()>;
    fn partner_proposal_withdrawal(&mut self, message: &str) -> MiniResult<Option<crate::federation::partner_orders::Withdrawal>>;
    fn insert_partner_proposal_withdrawal(&mut self, message: &str, row: &crate::federation::partner_orders::Withdrawal) -> MiniResult<()>;
    fn partner_counter_decision(&mut self, message: &str) -> MiniResult<Option<crate::federation::partner_orders::CounterDecision>>;
    fn insert_partner_counter_decision(&mut self, message: &str, row: &crate::federation::partner_orders::CounterDecision) -> MiniResult<()>;
    fn partner_order_proposal_page(&mut self, org: &str, author: &str, before_at: i64, before_request: &str, limit: usize)
        -> MiniResult<Vec<crate::federation::partner_orders::ProposalListRow>>;
    fn discard_partner_order_draft(&mut self, org: &str, author: &str, request: &str, now: i64) -> MiniResult<()>;
    fn partner_order_draft_page(&mut self, org: &str, author: &str, before_at: i64, before_request: &str, limit: usize)
        -> MiniResult<Vec<crate::federation::partner_orders::DraftSummary>>;
    fn latest_service_transfer(&mut self, service: &str) -> MiniResult<Option<crate::service::agent_services::stewardship::Transfer>>;
    fn service_transfer(&mut self, id: &str) -> MiniResult<Option<crate::service::agent_services::stewardship::Transfer>>;
    fn insert_service_transfer(&mut self, row: &crate::service::agent_services::stewardship::Transfer) -> MiniResult<()>;
    fn settle_service_transfer(&mut self, row: &crate::service::agent_services::stewardship::Transfer) -> MiniResult<bool>;
    fn insert_service_revision(&mut self, r: &crate::service::agent_services::ServiceRevision) -> MiniResult<()>;
    fn link_work_order_service(&mut self, order: &str, id: &str, revision: i64) -> MiniResult<()>;
    fn work_order_service(&mut self, order: &str) -> MiniResult<Option<crate::service::agent_services::ServiceRevision>>;
    fn latest_service(&mut self, id: &str) -> MiniResult<Option<crate::service::agent_services::ServiceRevision>>;
    fn fixture_rehearsal_receipt(&mut self, project: &str, actor: &str, request: &str)
        -> MiniResult<Option<crate::service::playbooks::fixture_rehearsal::Receipt>>;
    fn insert_fixture_rehearsal_receipt(&mut self, project: &str, actor: &str, request: &str,
        receipt: &crate::service::playbooks::fixture_rehearsal::Receipt) -> MiniResult<()>;
    fn goal_proposal_order_options(&mut self, org: &str, workspace: &str, destinations: &[String], after: &str, limit: usize)
        -> MiniResult<Vec<crate::service::portfolio::goal_change::OrderOption>>;
    fn task_merge_receipt(&mut self, task: &str, actor: &str, request: &str) -> MiniResult<Option<crate::tasks::TaskMergeReceipt>>;
    fn insert_task_merge_receipt(&mut self, receipt: &crate::tasks::TaskMergeReceipt) -> MiniResult<()>;
    fn assigned_agent_admission(&mut self, task: &str, assignee: &str, operation: &str) -> MiniResult<Option<crate::tasks::AssignedAgentAdmission>>;
    fn assigned_agent_review_admitted(&mut self, task: &str, revision: &str) -> MiniResult<bool>;
    fn insert_assigned_agent_admission(&mut self, admission: &crate::tasks::AssignedAgentAdmission) -> MiniResult<()>;
    fn assigned_agent_result(&mut self, admission: &str) -> MiniResult<Option<crate::tasks::AssignedAgentResult>>;
    fn insert_assigned_agent_result(&mut self, result: &crate::tasks::AssignedAgentResult) -> MiniResult<()>;
    fn assigned_agent_review_receipt(&mut self, admission: &str) -> MiniResult<Option<crate::tasks::AssignedAgentReviewReceipt>>;
    fn insert_assigned_agent_review_receipt(&mut self, receipt: &crate::tasks::AssignedAgentReviewReceipt) -> MiniResult<()>;
    fn assigned_agent_plan_for_review(&mut self, task: &str, reviewer: &str, workflow: &str, revision: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentResult>>;
    fn assigned_agent_plan_signoff(&mut self, task: &str, result: &str, reviewer: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentPlanSignoff>>;
    fn insert_assigned_agent_plan_signoff(&mut self, result: &str, recorded_at: i64) -> MiniResult<bool>;
    fn assigned_agent_plan_changes(&mut self, task: &str, result: &str, actor: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentPlanChanges>>;
    fn assigned_agent_revision_decision(&mut self, task: &str, original: &str, draft: &str, actor: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentRevisionDecision>>;
    fn insert_assigned_agent_revision_decision(&mut self, receipt: &crate::tasks::AssignedAgentRevisionDecision)
        -> MiniResult<bool>;
    fn assigned_agent_revision_publication(&mut self, draft: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentRevisionPublication>>;
    fn insert_assigned_agent_revision_publication(&mut self, receipt: &crate::tasks::AssignedAgentRevisionPublication)
        -> MiniResult<bool>;
    fn assigned_agent_revision_draft(&mut self, admission: &str) -> MiniResult<Option<crate::tasks::AssignedAgentRevisionDraft>>;
    fn insert_assigned_agent_revision_draft(&mut self, draft: &crate::tasks::AssignedAgentRevisionDraft) -> MiniResult<bool>;
    fn assigned_plan_successor_draft(&mut self, admission: &str, parent: &str) -> MiniResult<Option<crate::tasks::AssignedPlanSuccessorDraft>>;
    fn insert_assigned_plan_successor_draft(&mut self, draft: &crate::tasks::AssignedPlanSuccessorDraft) -> MiniResult<bool>;
    fn assigned_plan_successor_publication(&mut self, draft: &str) -> MiniResult<Option<crate::tasks::AssignedPlanSuccessorPublication>>;
    fn has_assigned_plan_published_child(&mut self, parent: &str) -> MiniResult<bool>;
    fn insert_assigned_plan_successor_publication(&mut self, receipt: &crate::tasks::AssignedPlanSuccessorPublication) -> MiniResult<bool>;
    fn assigned_plan_successor_decision(&mut self, task: &str, original: &str, parent: &str, child: &str, actor: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentRevisionDecision>>;
    fn insert_assigned_plan_successor_decision(&mut self, receipt: &crate::tasks::AssignedAgentRevisionDecision) -> MiniResult<bool>;
    fn insert_assigned_agent_plan_changes(&mut self, result: &str, feedback: &str, at: i64) -> MiniResult<bool>;

    fn fixture_result_publication(&mut self, job: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::result::Publication>>;
    fn insert_fixture_result_publication(&mut self, publication: &crate::service::p107_fixture_dispatch::result::Publication) -> MiniResult<()>;
    fn latest_fixture_review(&mut self, job: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::ReviewRevision>>;
    fn latest_fixture_replacement_goal(&mut self, job: &str) -> MiniResult<Option<String>>;
    fn fixture_review_request(&mut self, job: &str, actor: &str, request: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::ReviewRevision>>;
    fn insert_fixture_review(&mut self, review: &crate::service::p107_fixture_dispatch::ReviewRevision) -> MiniResult<()>;
    fn fixture_control_version(&mut self, job: &str) -> MiniResult<i64>;
    fn fixture_control_request(&mut self, job: &str, actor: &str, request: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::Control>>;
    fn insert_fixture_control(&mut self, control: &crate::service::p107_fixture_dispatch::Control) -> MiniResult<()>;
    fn fixture_pool_policy_version(&mut self, pool: &str, team: &str) -> MiniResult<(i64, i64)>;
    fn fixture_dispatch_for_order(&mut self, order: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::Dispatch>>;
    fn fixture_dispatch_for_job(&mut self, job: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::Dispatch>>;
    fn insert_fixture_dispatch(&mut self, dispatch: &crate::service::p107_fixture_dispatch::Dispatch) -> MiniResult<()>;
    fn goal_hold_by_binding(&mut self, binding: &str) -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::holds::Hold>>;
    fn last_released_goal_hold(&mut self, order: &str) -> MiniResult<Option<String>>;
    fn active_goal_hold(&mut self, order: &str) -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::holds::Hold>>;
    fn goal_hold(&mut self, id: &str) -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::holds::Hold>>;
    fn insert_goal_hold(&mut self, hold: &crate::service::portfolio::goal_change::team_review::holds::Hold) -> MiniResult<()>;
    fn release_goal_hold(&mut self, id: &str, now: i64) -> MiniResult<()>;
    fn goal_team_decision(&mut self, share: &str) -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::Decision>>;
    fn insert_goal_team_decision(&mut self, share: &str, decision: &crate::service::portfolio::goal_change::team_review::Decision) -> MiniResult<()>;
    fn goal_reviews_for_team(&mut self, recipient: &str, org: &str, after: &str, limit: usize)
        -> MiniResult<Vec<crate::service::portfolio::goal_change::team_review::Share>>;
    fn goal_review_share(&mut self, id: &str)
        -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::Share>>;
    fn goal_review_share_for_team(&mut self, portfolio: &str, requestor: &str, revision: i64, recipient: &str)
        -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::Share>>;
    fn insert_goal_review_share(&mut self, share: &crate::service::portfolio::goal_change::team_review::Share) -> MiniResult<()>;
    fn latest_goal_proposal_revision(&mut self, portfolio: &str, workspace: &str) -> MiniResult<i64>;
    fn goal_proposal(&mut self, portfolio: &str, workspace: &str, revision: i64)
        -> MiniResult<Option<crate::service::portfolio::goal_change::Proposal>>;
    fn goal_proposal_by_request(&mut self, portfolio: &str, workspace: &str, author: &str, request: &str)
        -> MiniResult<Option<crate::service::portfolio::goal_change::Proposal>>;
    fn insert_goal_proposal(&mut self, portfolio: &str, workspace: &str, proposal: &crate::service::portfolio::goal_change::Proposal)
        -> MiniResult<()>;
    fn offered_shared_action_fixtures(&mut self, org: &str, viewer: &str, after_owner: &str, after_revision: i64, limit: usize)
        -> MiniResult<Vec<(String, String, i64)>>;
    fn shared_action_fixture(&mut self, owner: &str, revision: i64) -> MiniResult<Option<crate::service::shared_action_fixture::Publication>>;
    fn insert_shared_action_fixture(&mut self, owner: &str, revision: i64, audience: &str, contract: &serde_json::Value) -> MiniResult<()>;
    fn retire_shared_action_fixture(&mut self, owner: &str, revision: i64) -> MiniResult<()>;
    fn service_directory(&mut self, org: &str, ws: &str, lead: bool) -> MiniResult<Vec<crate::service::agent_services::ServiceRevision>>;
    fn insert_service_rehearsal(&mut self, row: &crate::service::agent_services::rehearsals::Publication) -> MiniResult<()>;
    fn service_rehearsal(&mut self, id: &str) -> MiniResult<Option<crate::service::agent_services::rehearsals::Publication>>;
    fn service_rehearsal_by_request(&mut self, service: &str, author: &str, request: &str)
        -> MiniResult<Option<crate::service::agent_services::rehearsals::Publication>>;
    fn service_pilot_plan(&mut self, publication: &str) -> MiniResult<Option<(String, String, i64)>>;
    fn insert_service_pilot_plan(&mut self, publication: &str, digest: &str, snapshot: &str, at: i64) -> MiniResult<()>;
    fn service_pilot_plan_decisions(&mut self, publication: &str) -> MiniResult<Vec<(String, String, i64)>>;
    fn insert_service_pilot_plan_decision(&mut self, publication: &str, role: &str, choice: &str, at: i64) -> MiniResult<()>;
    fn service_rehearsal_decision(&mut self, id: &str) -> MiniResult<Option<(String, i64, Option<String>)>>;
    fn insert_service_rehearsal_decision(&mut self, id: &str, action: &str, at: i64, feedback: Option<&str>) -> MiniResult<()>;
    fn service_rehearsal_summaries(
        &mut self, direction: crate::service::agent_services::rehearsals::ReviewDirection,
        ws: &str, actor: &str, before_at: i64, before_id: &str, limit: i64,
    ) -> MiniResult<Vec<crate::service::agent_services::rehearsals::ReviewSummary>>;
    fn insert_assignment_offer(&mut self, row: &crate::service::work_orders::assignment::Offer) -> MiniResult<()>;
    fn assignment_offer(&mut self, order: &str, offer: &str) -> MiniResult<Option<crate::service::work_orders::assignment::Offer>>;
    fn assignment_offer_receipt(&mut self, order: &str, lead: &str, request: &str) -> MiniResult<Option<crate::service::work_orders::assignment::Offer>>;
    fn recent_assignment_offer(&mut self, order: &str, actor: &str, incoming: bool) -> MiniResult<Option<crate::service::work_orders::assignment::Offer>>;
    fn has_open_assignment_offer(&mut self, order: &str, now: i64) -> MiniResult<bool>;
    fn accept_assignment_offer(&mut self, order: &str, offer: &str, nominee: &str, now: i64) -> MiniResult<bool>;
    fn dismiss_assignment_offer(&mut self, order: &str, offer: &str, state: &str, now: i64) -> MiniResult<bool>;
    fn insert_work_order(&mut self, w: &WorkOrderRow) -> MiniResult<()>;
    fn work_order_by_id(&mut self, id: &str) -> MiniResult<Option<WorkOrderRow>>;
    /// The order a requesting team already sent under this key, if any.
    fn work_order_by_key(&mut self, from_workspace_id: &str, dedupe_key: &str) -> MiniResult<Option<WorkOrderRow>>;
    /// Every order a workspace sent or received, newest first.
    fn work_orders_for_workspace(&mut self, workspace_id: &str) -> MiniResult<Vec<WorkOrderRow>>;
    /// Writes the order's changeable fields if it is still in `was`; false when someone else moved it first.
    fn update_work_order(&mut self, w: &WorkOrderRow, was: WorkOrderStatus) -> MiniResult<bool>;

    // release readiness decision records (Prompt 60; crate::release_decision)
    fn release_insert_record(&mut self, r: &crate::release_decision::RecordRow) -> MiniResult<()>;
    fn release_record(&mut self, id: &str) -> MiniResult<Option<crate::release_decision::RecordRow>>;
    fn release_records_for_org(&mut self, org_id: &str) -> MiniResult<Vec<crate::release_decision::RecordRow>>;
    /// Freezes the record at `version` unless it already is; returns whether this call froze it.
    fn release_freeze(&mut self, id: &str, version: i64, outcome: &str, at: i64) -> MiniResult<bool>;
    fn release_insert_version(&mut self, v: &crate::release_decision::VersionRow) -> MiniResult<()>;
    /// Every version of the record, oldest first.
    fn release_versions(&mut self, record_id: &str) -> MiniResult<Vec<crate::release_decision::VersionRow>>;
    fn release_insert_action(&mut self, a: &crate::release_decision::ActionRow) -> MiniResult<()>;
    /// Every sign-off and decision of the record, oldest first.
    fn release_actions(&mut self, record_id: &str) -> MiniResult<Vec<crate::release_decision::ActionRow>>;

    // run handoffs
    /// Fails with `Conflict` while the run has an offer still `offered`, or one already `accepted`.
    fn insert_handoff(&mut self, h: &HandoffRow) -> MiniResult<()>;
    fn handoff_by_id(&mut self, id: &str) -> MiniResult<Option<HandoffRow>>;
    /// The offer on `run_id` from `from_user_id` that is still `offered`, if any.
    fn open_handoff_for_run(&mut self, from_user_id: &str, run_id: &str) -> MiniResult<Option<HandoffRow>>;
    /// Offers `user_id` made in the org (any state), newest first.
    fn handoffs_sent(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<HandoffRow>>;
    /// Offers made to `user_id` in the org (any state), newest first.
    fn handoffs_received(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<HandoffRow>>;
    /// Moves an `offered` handoff still at `d.expected_version` to `d.status`, bumping the version. Returns false when
    /// the handoff is no longer `offered` or another transition already bumped the version (that transition won).
    fn decide_handoff(&mut self, d: &HandoffDecision) -> MiniResult<bool>;
    /// Marks every offer still `offered` whose `expires_at` is at or before `now` expired; returns them as now stored.
    fn expire_handoffs(&mut self, now: i64) -> MiniResult<Vec<HandoffRow>>;

    fn insert_handoff_preparation(&mut self, prep: &HandoffPreparation) -> MiniResult<()>;
    fn handoff_preparation(&mut self, handoff: &str) -> MiniResult<Option<HandoffPreparation>>;
    fn handoff_preparation_by_request(&mut self, handoff: &str, request: &str) -> MiniResult<Option<HandoffPreparation>>;
    fn closed_handoff_attempt(&mut self, handoff: &str, id: Option<&str>) -> MiniResult<Option<HandoffPreparation>>;
    fn close_handoff_attempt(&mut self, handoff: &str, id: &str, at: i64) -> MiniResult<bool>;
    fn cancel_handoff_preparation(&mut self, handoff: &str, id: &str, now: i64) -> MiniResult<bool>;
    fn start_handoff_preparation(&mut self, handoff: &str, id: &str, dispatch: &str, at: i64) -> MiniResult<bool>;
    fn finish_handoff_preparation(&mut self, handoff: &str, id: &str, dispatch: &str, output: &str, at: i64) -> MiniResult<bool>;

    // org model gateway (docs/design/portal-realtime-and-gateway.md § 5)
    fn gateway_config(&mut self, org_id: &str) -> MiniResult<Option<GatewayConfigRow>>;
    fn put_gateway_config(&mut self, row: &GatewayConfigRow) -> MiniResult<()>;
    /// Adds one metered request to the ledger row of `(org, workspace, user, day)` (`workspace_id` is `""` for none).
    fn gateway_usage_record(&mut self, org_id: &str, workspace_id: &str, user_id: &str, month_ym: &str, day_ymd: &str, add: &UsageTotals) -> MiniResult<()>;
    fn gateway_usage_sum(&mut self, org_id: &str, filter: &UsageFilter) -> MiniResult<UsageTotals>;
    /// `(workspace id or "", totals)` of one month, biggest spender first.
    fn gateway_usage_by_workspace(&mut self, org_id: &str, month_ym: &str) -> MiniResult<Vec<(String, UsageTotals)>>;
    /// `(user id, totals)` of one month, biggest spender first: who used the budget.
    fn gateway_usage_by_user(&mut self, org_id: &str, month_ym: &str) -> MiniResult<Vec<(String, UsageTotals)>>;
    /// Records one gateway decision (`org_gateway_requests`).
    fn gateway_request_insert(&mut self, row: &GatewayRequestRow) -> MiniResult<()>;
    /// Moves a `waiting` request to its final `state` with what it cost. A request that is no longer `waiting` is left alone.
    fn gateway_request_finish(&mut self, id: &str, state: &str, reason: Option<&str>, usage: &UsageTotals, at: i64) -> MiniResult<bool>;
    /// Records provider acceptance without final usage, leaving the original held amount in place.
    fn gateway_note_usage_reference(&mut self, id: &str, provider_reference: &str) -> MiniResult<()>;
    fn gateway_estimate_correction(&mut self, org: &str, id: &str) -> MiniResult<Option<GatewayEstimateCorrection>>;
    fn gateway_correct_estimate(&mut self, org: &str, correction: &GatewayEstimateCorrection) -> MiniResult<bool>;
    fn gateway_estimate_review(&mut self, org: &str, id: &str) -> MiniResult<Option<GatewayEstimateReview>>;
    fn gateway_note_usage_unconfirmed(&mut self, id: &str, at: i64, provider_reference: Option<&str>) -> MiniResult<()>;
    fn gateway_usage_hold_review(&mut self, org: &str, id: &str) -> MiniResult<Option<GatewayUsageHoldReview>>;
    fn gateway_usage_review_closure(&mut self, org: &str, id: &str, revision: i64) -> MiniResult<Option<GatewayUsageReviewClosure>>;
    fn gateway_close_usage_review(&mut self, org: &str, closure: &GatewayUsageReviewClosure) -> MiniResult<bool>;
    fn gateway_usage_hold_release_receipt(&mut self, org: &str, id: &str) -> MiniResult<Option<GatewayUsageHoldRelease>>;
    fn gateway_release_usage_hold(&mut self, org: &str, release: &GatewayUsageHoldRelease) -> MiniResult<bool>;
    fn gateway_usage_hold_charge_receipt(&mut self, org: &str, id: &str) -> MiniResult<Option<GatewayUsageHoldCharge>>;
    fn gateway_book_usage_hold(&mut self, org: &str, charge: &GatewayUsageHoldCharge) -> MiniResult<bool>;
    /// Recent candidates for the member’s request key, including terminal no-charge release decisions.
    fn gateway_idempotency_candidates(&mut self, org_id: &str, user_id: &str, key: &str) -> MiniResult<Vec<GatewayIdempotencyCandidate>>;
    /// Sum of recent in-flight estimates and unresolved provider-accepted holds, narrowed to a workspace and/or member.
    fn gateway_inflight_micros(&mut self, org_id: &str, workspace_id: Option<&str>, user_id: Option<&str>, since: i64) -> MiniResult<i64>;
    /// Gateway holds by workspace: total held and the subset with unconfirmed provider usage.
    fn gateway_inflight_by_workspace(&mut self, org_id: &str, since: i64) -> MiniResult<Vec<(String, i64, i64)>>;
    /// Already-booked usage estimates by workspace, in the same UTC settlement window as the ledger.
    fn gateway_booked_estimates_by_workspace(&mut self, org_id: &str, from: i64, through: i64) -> MiniResult<Vec<(String, i64)>>;
    /// Decided requests of one org, newest first.
    fn gateway_requests(&mut self, org_id: &str, filter: &GatewayRequestFilter) -> MiniResult<Vec<GatewayRequestRow>>;
    fn gateway_run_totals(&mut self, org_id: &str, run_id: &str, user_id: Option<&str>) -> MiniResult<Vec<GatewayRunMemberTotals>>;

    // shared team bots
    fn bots_for_org(&mut self, org_id: &str) -> MiniResult<Vec<BotRow>>;
    fn bot_by_id(&mut self, id: &str) -> MiniResult<Option<BotRow>>;
    fn insert_bot(&mut self, b: &BotRow) -> MiniResult<()>;
    fn update_bot(&mut self, b: &BotRow) -> MiniResult<()>;
    fn delete_bot(&mut self, id: &str) -> MiniResult<()>;

    // org access (join mode, allowed domains, SSO)
    fn org_access(&mut self, org_id: &str) -> MiniResult<Option<OrgAccessRow>>;
    fn put_org_access(&mut self, row: &OrgAccessRow) -> MiniResult<()>;
    /// Access rows whose join mode is `domain_auto_join` (every org that auto-admits by email domain).
    fn auto_join_access(&mut self) -> MiniResult<Vec<OrgAccessRow>>;

    // collab rooms (docs/design/collaborative-sdk-and-accessibility.md § 4.2)
    /// The room's head (highest `seq` handed out), `None` when the room does not exist.
    fn collab_room_head(&mut self, room: &CollabRoomKey) -> MiniResult<Option<i64>>;
    /// A cursor is valid only within the same room generation, even if the head matches.
    fn collab_room_cursor(&mut self, room: &CollabRoomKey) -> MiniResult<Option<(i64, String)>>;
    /// Creates the room with head 0 unless it exists.
    fn collab_room_create(&mut self, room: &CollabRoomKey, created_at: i64) -> MiniResult<()>;
    fn collab_room_set_head(&mut self, room: &CollabRoomKey, head: i64) -> MiniResult<()>;
    fn collab_entry(&mut self, room: &CollabRoomKey, ns: &str, key: &str) -> MiniResult<Option<CollabEntryRow>>;
    /// Entries and arrangement values (tombstones included) with `seq > since`, in `seq` order.
    fn collab_entries_since(&mut self, room: &CollabRoomKey, since: i64) -> MiniResult<Vec<CollabEntryRow>>;
    /// Inserts or replaces the row of `(room, ns, key)`.
    fn collab_put_entry(&mut self, room: &CollabRoomKey, e: &CollabEntryRow) -> MiniResult<()>;
    /// `(live rows, bytes of their JSON)`; tombstones do not count.
    fn collab_room_usage(&mut self, room: &CollabRoomKey) -> MiniResult<(i64, i64)>;
    /// Drops tombstones written before `before`; returns how many.
    fn collab_purge_tombstones(&mut self, room: &CollabRoomKey, before: i64) -> MiniResult<u64>;
    /// Drops the room and its entries; false when there was none.
    fn collab_delete_room(&mut self, room: &CollabRoomKey) -> MiniResult<bool>;
    /// Drops every room of a deleted workspace or project (all apps).
    fn collab_delete_scope(&mut self, scope_kind: &str, scope_id: &str) -> MiniResult<()>;

    fn walkthrough_share_receipt(&mut self, room: &CollabRoomKey, actor: &str, operation: &str) -> MiniResult<Option<WalkthroughShareReceipt>>;
    fn insert_walkthrough_share_receipt(&mut self, room: &CollabRoomKey, actor: &str, operation: &str, receipt: &WalkthroughShareReceipt, now: i64) -> MiniResult<()>;

    // Portal-owned workshop close proofs are never generic collab entries.
    fn canvas_workshop_live_entries(&mut self, room: &CollabRoomKey) -> MiniResult<Vec<CollabEntryRow>>;
    fn canvas_close_receipt(&mut self, room: &CollabRoomKey, workshop: &str) -> MiniResult<Option<(String, String)>>;
    fn insert_canvas_close_receipt(&mut self, room: &CollabRoomKey, workshop: &str, seal: &str, counted: &str) -> MiniResult<()>;

    // conversations and messages (docs/design/collaboration-framework.md)
    fn conversation_insert(&mut self, c: &ConversationRow, members: &[Address]) -> MiniResult<()>;
    fn conversation_by_id(&mut self, id: &str) -> MiniResult<Option<ConversationRow>>;
    /// The conversation `created_by` made with this retry key.
    fn conversation_by_client_id(&mut self, org: &str, created_by: &str, client_id: &str) -> MiniResult<Option<ConversationRow>>;
    fn conversation_by_dm_key(&mut self, org: &str, dm_key: &str) -> MiniResult<Option<ConversationRow>>;
    fn conversation_members(&mut self, id: &str) -> MiniResult<Vec<ConversationMember>>;
    /// [`Tx::conversation_members`] of several conversations in one read: `(conversation id, member)`, each
    /// conversation's members in the same order.
    fn conversation_members_of(&mut self, ids: &[&str]) -> MiniResult<Vec<(String, ConversationMember)>>;
    /// Adds `address`, reading the messages after `from_seq` (0: all of them) and with those unread; false when it was a
    /// member already.
    fn conversation_add_member(&mut self, id: &str, address: &Address, at: i64, from_seq: i64) -> MiniResult<bool>;
    /// False when `address` was not a member.
    fn conversation_remove_member(&mut self, id: &str, address: &Address) -> MiniResult<bool>;
    /// The open channel titled `title` in `scope`, the oldest if there were ever two.
    fn conversation_open_channel(&mut self, org: &str, scope: &ConversationScope, title: &str) -> MiniResult<Option<ConversationRow>>;
    /// Conversations of `org` with a member address `owner` answers for, most recent first.
    fn conversations_for_owner(&mut self, org: &str, owner: &str, kind: Option<ConversationKind>) -> MiniResult<Vec<ConversationRow>>;
    /// Moves `address`'s read mark forward to `seq` (never back).
    fn conversation_mark_read(&mut self, id: &str, address: &Address, seq: i64) -> MiniResult<()>;
    /// Drops the conversations of a deleted workspace or project.
    fn conversations_delete_scope(&mut self, scope: &ConversationScope) -> MiniResult<()>;
    /// Appends `m`: it must carry the conversation's next `seq`. Moves the head and `last_at`.
    fn message_insert(&mut self, m: &MessageRow) -> MiniResult<()>;
    fn message_by_id(&mut self, id: &str) -> MiniResult<Option<MessageRow>>;
    fn message_by_client_id(&mut self, conversation: &str, sender: &str, client_id: &str) -> MiniResult<Option<MessageRow>>;
    /// Messages with `seq > since` in `seq` order, at most `limit`.
    fn messages_after(&mut self, conversation: &str, since: i64, limit: usize) -> MiniResult<Vec<MessageRow>>;
    /// The last `limit` messages, in `seq` order.
    fn messages_tail(&mut self, conversation: &str, limit: usize) -> MiniResult<Vec<MessageRow>>;
    /// The latest message any bot but `to` sent at or after `since` into a conversation of `org` that `to` is a member of.
    fn message_latest_bot_to(&mut self, org: &str, to: &Address, since: i64) -> MiniResult<Option<MessageRow>>;

    // federation (docs/design/company-and-federation.md § 3)
    fn fed_policy(&mut self, org_id: &str) -> MiniResult<Option<crate::federation::PolicyRow>>;
    fn fed_put_policy(&mut self, row: &crate::federation::PolicyRow) -> MiniResult<()>;
    /// Every enabled org's policy.
    fn fed_policies_enabled(&mut self) -> MiniResult<Vec<crate::federation::policy::OrgPolicy>>;
    /// The org a person chose to receive outside mail in (it may no longer be one they are active in).
    fn fed_receive_org(&mut self, user_id: &str) -> MiniResult<Option<String>>;
    fn fed_put_receive_org(&mut self, user_id: &str, org_id: Option<&str>, at: i64) -> MiniResult<()>;
    /// Marks `conversation_id` as org `org_id`'s copy of the conversation that started at `origin` (`<portal>/<id>`).
    fn fed_copy_insert(&mut self, conversation_id: &str, org_id: &str, origin: &str) -> MiniResult<()>;
    fn fed_copy_by_origin(&mut self, org_id: &str, origin: &str) -> MiniResult<Option<String>>;
    /// Every copy of the conversation that started at `origin`: `(conversation, org)`.
    fn fed_copies(&mut self, origin: &str) -> MiniResult<Vec<(String, String)>>;
    fn fed_copy_origin(&mut self, conversation_id: &str) -> MiniResult<Option<String>>;
    /// Records a received message, its unresolved parent key if any, and links replies waiting for this message.
    fn fed_message_insert(&mut self, conversation_id: &str, key: &str, message_id: &str, pending_parent: Option<&str>) -> MiniResult<()>;
    fn fed_message_by_key(&mut self, conversation_id: &str, key: &str) -> MiniResult<Option<String>>;
    fn fed_message_key(&mut self, message_id: &str) -> MiniResult<Option<String>>;
    fn fed_notice_insert(&mut self, message_id: &str, detail: &serde_json::Value) -> MiniResult<()>;
    fn fed_notice(&mut self, message_id: &str) -> MiniResult<Option<serde_json::Value>>;
    /// Ignored when the message already has a row for that destination.
    fn fed_outbox_insert(&mut self, row: &crate::federation::OutboxRow) -> MiniResult<()>;
    /// Pending rows due at `now`, oldest first, at most `per_dest` for one destination: those for this portal's other orgs
    /// (`local`), or those for other portals.
    fn fed_outbox_due(&mut self, now: i64, limit: usize, per_dest: usize, local: bool) -> MiniResult<Vec<crate::federation::OutboxRow>>;
    /// Pending rows of an org, and of a sender (a user id).
    fn fed_outbox_pending(&mut self, org_id: &str, sender_id: &str) -> MiniResult<(i64, i64)>;
    fn fed_outbox_for_message(&mut self, message_id: &str) -> MiniResult<Vec<crate::federation::OutboxRow>>;
    fn fed_outbox_update(&mut self, id: &str, state: crate::federation::OutboxState, attempts: i64, next_at: i64, last_error: Option<&str>) -> MiniResult<()>;
    /// Someone on this portal outside the conversation's org whom it was opened to: they get its messages through the
    /// loopback. A former member of the org is never one, so they stop getting its messages as before.
    fn fed_outside_add(&mut self, conversation_id: &str, address: &Address) -> MiniResult<()>;
    fn fed_outside(&mut self, conversation_id: &str) -> MiniResult<Vec<Address>>;
    /// Partner review pilot (docs/design/partner-review.md): whether the org turned it on, by whom and when.
    fn fed_share_pilot(&mut self, org_id: &str) -> MiniResult<Option<(bool, String, i64)>>;
    fn fed_put_share_pilot(&mut self, org_id: &str, enabled: bool, by: &str, at: i64) -> MiniResult<()>;
    /// A new partner share; `Conflict` when the snapshot already has a live one.
    fn fed_share_insert(&mut self, row: &crate::federation::share::ShareRow) -> MiniResult<()>;
    fn fed_share_by_id(&mut self, id: &str) -> MiniResult<Option<crate::federation::share::ShareRow>>;
    /// The org's partner shares, newest first.
    fn fed_shares_for_org(&mut self, org_id: &str) -> MiniResult<Vec<crate::federation::share::ShareRow>>;
    /// Marks a live share revoked; `false` when it already was.
    fn fed_share_revoke(&mut self, id: &str, at: i64, by: &str) -> MiniResult<bool>;
    /// Counts an authorized open.
    fn fed_share_opened(&mut self, id: &str, at: i64) -> MiniResult<()>;
    /// Records a signed request's nonce; `true` when it was already there (a replay).
    fn fed_nonce_seen(&mut self, host: &str, nonce: &str, at: i64) -> MiniResult<bool>;
    /// Forgets nonces older than `nonces_before` and finished outbox rows older than `done_before`.
    fn fed_sweep(&mut self, nonces_before: i64, done_before: i64) -> MiniResult<()>;
    /// Whether [`Tx::fed_sweep`] with the same bounds would delete anything. Reads only.
    fn fed_sweep_due(&mut self, nonces_before: i64, done_before: i64) -> MiniResult<bool>;

    /// Audit rows written through this transaction so far, drained. The [`Store`] turns them into
    /// real-time events once the transaction has committed.
    /// The shared compute pool's tables (`crate::compute_pool`).
    fn pool(&mut self) -> &mut dyn crate::compute_pool::store::PoolTx;
    fn take_audit_log(&mut self) -> Vec<AuditRow>;
    /// Whether this transaction mutated auth (tokens/devices/users) or permission/membership state.
    /// Defaults to `(true, true)` for fail-closed invalidation on non-SQLite backends.
    fn dirty_flags(&mut self) -> (bool, bool) {
        (true, true)
    }

    /// Granular invalidation metadata for targeted O(1) cache & EventHub updates.
    fn take_dirty_info(&mut self) -> DirtyInfo {
        let (a, p) = self.dirty_flags();
        DirtyInfo {
            global_auth: a,
            global_perm: p || a,
            ..Default::default()
        }
    }

    /// Batched stream-open scope snapshot for one user in one org.
    fn user_stream_scopes(
        &mut self,
        org_id: &str,
        user_id: &str,
        is_operator: bool,
    ) -> MiniResult<crate::events::StreamScopes> {
        let org_role = self
            .org_member(org_id, user_id)?
            .filter(|m| m.status == MemberStatus::Active)
            .map(|m| m.role);
        if !is_operator && org_role.is_none() {
            return Ok(crate::events::StreamScopes::default());
        }
        let is_admin = is_operator || org_role.is_some_and(|r| r.is_admin());
        let is_approver = is_admin || org_role == Some(OrgRole::Approver);
        let mut workspaces = Vec::new();
        let mut projects = Vec::new();
        for w in self.workspaces_for_org(org_id)? {
            if !is_admin && self.scope_member_role(MemberScope::Workspace, &w.id, user_id)?.is_some() {
                workspaces.push(w.id.clone());
            }
            for p in self.projects_for_workspace(&w.id)? {
                if !is_admin && self.scope_member_role(MemberScope::Project, &p.id, user_id)?.is_some() {
                    projects.push((p.id, w.id.clone()));
                }
            }
        }
        let mut conversations = Vec::new();
        for c in self.conversations_for_owner(org_id, user_id, None)? {
            let floor = self
                .conversation_members(&c.id)?
                .into_iter()
                .filter(|m| m.address.owner() == user_id)
                .map(|m| m.from_seq)
                .min()
                .unwrap_or(0);
            conversations.push((c.id, floor));
        }
        Ok(crate::events::StreamScopes {
            active: true,
            is_admin,
            is_approver,
            workspaces,
            projects,
            conversations,
        })
    }

    /// `(total_tasks_on_board, next_position_in_column)` in one O(1) aggregate query.
    fn board_task_stats(&mut self, board_id: &str, column_id: &str) -> MiniResult<(usize, i64)> {
        let existing = self.tasks_for_board(board_id)?;
        let pos = existing
            .iter()
            .filter(|t| t.column_id == column_id)
            .map(|t| t.position + 1)
            .max()
            .unwrap_or(0);
        Ok((existing.len(), pos))
    }

    /// Comment count for one task without loading comment bodies.
    fn task_comment_count(&mut self, task_id: &str) -> MiniResult<i64> {
        Ok(self.task_comments(task_id)?.len() as i64)
    }

    /// Lightweight `(id, column_id, position, created_at)` list for board repositioning.
    fn task_positions_for_board(&mut self, board_id: &str) -> MiniResult<Vec<(String, String, i64, i64)>> {
        Ok(self
            .tasks_for_board(board_id)?
            .into_iter()
            .map(|t| (t.id, t.column_id, t.position, t.created_at))
            .collect())
    }

    /// Targeted lookup of active org members matching candidate mention ids, emails, or spaceless names.
    fn mentioned_org_users(
        &mut self,
        org_id: &str,
        author: &str,
        ids: &[&str],
        emails: &[&str],
        compact_names: &[&str],
    ) -> MiniResult<Vec<User>> {
        Ok(self
            .org_members(org_id)?
            .into_iter()
            .filter(|(m, u)| {
                m.status == MemberStatus::Active
                    && u.id != author
                    && (ids.contains(&u.id.as_str())
                        || emails.contains(&u.email.as_str())
                        || compact_names.contains(&u.name.replace(' ', "").as_str()))
            })
            .map(|(_, u)| u)
            .collect())
    }

    /// Batched user lookup by IDs.
    fn users_by_ids(&mut self, ids: &[&str]) -> MiniResult<Vec<User>> {
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            if let Some(u) = self.user_by_id(id)? {
                out.push(u);
            }
        }
        Ok(out)
    }

    /// Latest message of each conversation in `conv_ids` in one batched read.
    fn messages_tail_of(&mut self, conv_ids: &[&str]) -> MiniResult<Vec<(String, MessageRow)>> {
        let mut out = Vec::with_capacity(conv_ids.len());
        for cid in conv_ids {
            if let Some(m) = self.messages_tail(cid, 1)?.pop() {
                out.push(((*cid).to_string(), m));
            }
        }
        Ok(out)
    }

    /// Batched federation key and notice lookup for a page of messages.
    fn fed_message_meta_of(
        &mut self,
        msg_ids: &[&str],
    ) -> MiniResult<(
        std::collections::HashMap<String, String>,
        std::collections::HashMap<String, serde_json::Value>,
    )> {
        let mut keys = std::collections::HashMap::new();
        let mut notices = std::collections::HashMap::new();
        for id in msg_ids {
            if let Some(k) = self.fed_message_key(id)? {
                keys.insert((*id).to_string(), k);
            } else if let Some(n) = self.fed_notice(id)? {
                notices.insert((*id).to_string(), n);
            }
        }
        Ok((keys, notices))
    }

    /// Optional fast-path collab room write helper returning `(live_count, live_bytes)` if tracked incrementally.
    fn collab_put_entry_tracked(
        &mut self,
        room: &CollabRoomKey,
        e: &CollabEntryRow,
        _prev_tomb: Option<bool>,
        _prev_bytes: i64,
    ) -> MiniResult<()> {
        self.collab_put_entry(room, e)
    }

    /// Write a single `collab_entries` row using pre-serialized JSON without updating `collab_rooms` yet.
    /// Pair with [`Tx::collab_room_finish_batch`] once per request batch.
    fn collab_put_entry_raw(
        &mut self,
        room: &CollabRoomKey,
        e: &CollabEntryRow,
        _val_json: &str,
        _fv_json: &str,
    ) -> MiniResult<()> {
        self.collab_put_entry(room, e)
    }

    /// Apply a batch's final `head`, `delta_count`, and `delta_bytes` to `collab_rooms` in one statement and return `(live_count, live_bytes)`.
    fn collab_room_finish_batch(
        &mut self,
        room: &CollabRoomKey,
        head: i64,
        _delta_count: i64,
        _delta_bytes: i64,
    ) -> MiniResult<(i64, i64)> {
        self.collab_room_set_head(room, head)?;
        self.collab_room_usage(room)
    }

    // stats
    fn table_count(&mut self, table: CountTable) -> MiniResult<i64>;
}

/// Granular invalidation metadata collected during a write transaction so `Store` can perform
/// surgical O(1) cache evictions and live-stream updates instead of wiping 1M+ cached entries.
#[derive(Debug, Default)]
pub struct DirtyInfo {
    pub global_auth: bool,
    pub global_perm: bool,
    pub revoked_token_hashes: Vec<String>,
    pub evicted_token_hashes: Vec<String>,
    pub dirty_perm_users: Vec<String>,
    pub dirty_conversations: Vec<String>,
    pub membership_deltas: Vec<crate::events::MembershipDelta>,
}

#[derive(Debug, Clone, Copy)]
pub enum CountTable {
    Users,
    Orgs,
    Devices,
    Listings,
    Invites,
    AuditRows,
}

/// Result of one job inside a batched write transaction.
pub struct BatchJobOut {
    pub res: MiniResult<()>,
    pub audit: Vec<AuditRow>,
    pub dirty: DirtyInfo,
}

/// A database backend: runs a closure inside one transaction (and optionally batches multiple writes in one WAL commit).
pub trait Backend: Send + Sync + 'static {
    fn run(&self, write: bool, f: &mut dyn FnMut(&mut dyn Tx) -> MiniResult<()>) -> MiniResult<()>;

    /// Executes a batch of write closures, committing successful jobs atomically (group commit).
    /// Individual job errors roll back only that job via SQLite SAVEPOINT.
    fn run_write_batch(
        &self,
        jobs: &mut [WriteJob],
    ) -> Vec<BatchJobOut> {
        let mut out = Vec::with_capacity(jobs.len());
        for job in jobs.iter_mut() {
            let mut audit = Vec::new();
            let mut dirty = DirtyInfo::default();
            let res = self.run(true, &mut |tx| {
                job(tx)?;
                audit = tx.take_audit_log();
                dirty = tx.take_dirty_info();
                Ok(())
            });
            out.push(BatchJobOut { res, audit, dirty });
        }
        out
    }
}

const CACHE_SHARDS: usize = 256;
const AUTH_SHARD_MAX: usize = 8192; // 256 * 8192 = 2,097,152 cached Mini clients (> 10L / 1M!)
const VIS_SHARD_MAX: usize = 16384; // 256 * 16384 = 4,194,304 visibility entries
const PRESENCE_SHARD_MAX: usize = 8192;
const WRITE_BATCH_MAX: usize = 64;

#[derive(Clone)]
struct CachedAuth {
    caller: Arc<crate::service::Caller>,
    expires_at: i64,
    last_used_at: i64,
    auth_ver: u64,
}

/// Cached scope access for zero-SQLite `POST .../presence` heartbeats.
#[derive(Clone)]
pub struct CachedCollabPresenceAccess {
    pub org_id: Arc<str>,
    pub workspace_id: Arc<str>,
    pub project_id: Option<Arc<str>>,
    pub collab_role: &'static str,
    pub(crate) perm_ver: u64,
    pub(crate) user_perm_ver: u64,
}

#[derive(Clone)]
struct TouchEntry {
    device_id: Option<String>,
    at: i64,
}

#[inline]
fn shard_idx<K: std::hash::Hash + ?Sized>(key: &K) -> usize {
    use std::hash::Hasher;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    key.hash(&mut h);
    (h.finish() as usize) & (CACHE_SHARDS - 1)
}

#[inline]
fn digest_shard(digest: &[u8; 32]) -> usize {
    (digest[0] as usize) & (CACHE_SHARDS - 1)
}

type WriteJob = Box<dyn FnMut(&mut dyn Tx) -> MiniResult<()> + Send>;
type DbJob = Box<dyn FnOnce() + Send + 'static>;

struct QueuedWrite {
    run: WriteJob,
    finish: Box<dyn FnOnce(MiniResult<()>) + Send + 'static>,
}

pub(crate) const WRITE_BACKLOG: usize = 64;
const READ_BACKLOG: usize = 512;

struct ReadQueue {
    jobs: std::sync::Mutex<(std::collections::VecDeque<DbJob>, bool)>,
    cv: std::sync::Condvar,
    capacity: usize,
    accepted: std::sync::atomic::AtomicU64,
}

impl ReadQueue {
    fn new(capacity: usize) -> Arc<Self> {
        Arc::new(Self {
            jobs: std::sync::Mutex::new((std::collections::VecDeque::new(), false)),
            cv: std::sync::Condvar::new(),
            capacity,
            accepted: std::sync::atomic::AtomicU64::new(0),
        })
    }
    fn push(&self, job: DbJob) -> MiniResult<()> {
        let mut g = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if g.0.len() >= self.capacity {
            return Err(MiniError::new(ErrorCode::RateLimited, "The Portal database is busy. Try again shortly.")
                .with_detail(serde_json::json!({"code": "database_busy", "retryAfterMs": 1000})));
        }
        g.0.push_back(job);
        self.accepted.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.cv.notify_one();
        Ok(())
    }
    fn close(&self) {
        let mut g = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        g.1 = true;
        self.cv.notify_all();
    }
}

struct WriteQueue {
    jobs: std::sync::Mutex<(std::collections::VecDeque<QueuedWrite>, bool)>,
    cv: std::sync::Condvar,
    capacity: usize,
}

impl WriteQueue {
    fn new(capacity: usize) -> Arc<Self> {
        Arc::new(Self {
            jobs: std::sync::Mutex::new((std::collections::VecDeque::new(), false)),
            cv: std::sync::Condvar::new(),
            capacity,
        })
    }
    fn push(&self, job: QueuedWrite) -> MiniResult<()> {
        let mut g = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if g.0.len() >= self.capacity {
            return Err(MiniError::new(ErrorCode::RateLimited, "The Portal database is busy. Try again shortly.")
                .with_detail(serde_json::json!({"code": "database_busy", "retryAfterMs": 1000})));
        }
        g.0.push_back(job);
        self.cv.notify_one();
        Ok(())
    }
    fn close(&self) {
        let mut g = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        g.1 = true;
        self.cv.notify_all();
    }
}

/// Dedicated OS worker threads for SQLite read/write transactions so long-running Tokio
/// `spawn_blocking` tasks (e.g. 30-minute streaming LLM gateway proxy calls or Argon2)
/// can never starve or deadlock database access.
struct DbPool {
    write_q: Arc<WriteQueue>,
    read_q: Arc<ReadQueue>,
}

impl DbPool {
    fn new(
        reader_threads: usize,
        backend: Arc<dyn Backend>,
        events: Arc<EventHub>,
        caches: Arc<StoreCaches>,
        versions: Arc<VersionState>,
    ) -> Self {
        let write_q = WriteQueue::new(WRITE_BACKLOG);
        let read_q = ReadQueue::new(READ_BACKLOG);
        Self::spawn_writer(write_q.clone(), backend, events, caches, versions);
        let readers = reader_threads.clamp(2, 32);
        for i in 0..readers {
            Self::spawn_reader(&format!("portal-db-r{i}"), read_q.clone());
        }
        Self { write_q, read_q }
    }

    fn spawn_writer(
        q: Arc<WriteQueue>,
        backend: Arc<dyn Backend>,
        events: Arc<EventHub>,
        caches: Arc<StoreCaches>,
        versions: Arc<VersionState>,
    ) {
        let spawned = std::thread::Builder::new().name("portal-db-w".into()).spawn(move || loop {
            let mut batch: Vec<QueuedWrite> = {
                let mut g = q.jobs.lock().unwrap_or_else(|e| e.into_inner());
                loop {
                    if !g.0.is_empty() {
                        let take = g.0.len().min(WRITE_BATCH_MAX);
                        break g.0.drain(..take).collect();
                    }
                    if g.1 {
                        break Vec::new();
                    }
                    g = q.cv.wait(g).unwrap_or_else(|e| e.into_inner());
                }
            };
            if batch.is_empty() {
                break;
            }
            let mut runs: Vec<WriteJob> = Vec::with_capacity(batch.len());
            let mut finishes: Vec<Box<dyn FnOnce(MiniResult<()>) + Send + 'static>> =
                Vec::with_capacity(batch.len());
            for item in batch.drain(..) {
                runs.push(item.run);
                finishes.push(item.finish);
            }
            let outcomes = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                backend.run_write_batch(&mut runs)
            }));
            match outcomes {
                Ok(results) => {
                    for (outcome, finish) in results.into_iter().zip(finishes) {
                        if outcome.res.is_ok() {
                            apply_dirty_info(&versions, &caches, &events, outcome.dirty);
                            events.publish_audit(&outcome.audit);
                        }
                        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            finish(outcome.res);
                        }));
                    }
                }
                Err(_) => {
                    tracing::error!(thread = "portal-db-w", "a database write batch panicked; transactions were rolled back");
                    drop(finishes);
                }
            }
        });
        if let Err(e) = spawned {
            tracing::error!(thread = "portal-db-w", error = %e, "could not start database writer thread");
        }
    }

    fn spawn_reader(name: &str, q: Arc<ReadQueue>) {
        let thread = name.to_string();
        let spawned = std::thread::Builder::new().name(name.into()).spawn(move || loop {
            let job = {
                let mut g = q.jobs.lock().unwrap_or_else(|e| e.into_inner());
                loop {
                    if let Some(j) = g.0.pop_front() {
                        break Some(j);
                    }
                    if g.1 {
                        break None;
                    }
                    g = q.cv.wait(g).unwrap_or_else(|e| e.into_inner());
                }
            };
            match job {
                Some(j) => {
                    if std::panic::catch_unwind(std::panic::AssertUnwindSafe(j)).is_err() {
                        tracing::error!(thread = %thread, "a database job panicked; its transaction was rolled back");
                    }
                }
                None => break,
            }
        });
        if let Err(e) = spawned {
            tracing::error!(thread = %name, error = %e, "could not start a database worker thread");
        }
    }
}

impl Drop for DbPool {
    fn drop(&mut self) {
        self.write_q.close();
        self.read_q.close();
    }
}

type PresenceShard = std::collections::HashMap<(String, String, String, String), CachedCollabPresenceAccess>;
/// One shard of the visibility cache: `(global_perm_ver, user_perm_ver, conv_perm_ver, visible)`.
type VisShard = std::collections::HashMap<VisKey, (u64, u64, u64, bool)>;

struct VisKey {
    org: String,
    user: String,
    audience: crate::events::Audience,
}

trait VisKeyParts {
    fn parts(&self) -> (&str, &str, &crate::events::Audience);
}

impl VisKeyParts for VisKey {
    fn parts(&self) -> (&str, &str, &crate::events::Audience) {
        (&self.org, &self.user, &self.audience)
    }
}

impl VisKeyParts for (&str, &str, &crate::events::Audience) {
    fn parts(&self) -> (&str, &str, &crate::events::Audience) {
        (self.0, self.1, self.2)
    }
}

impl<'a> std::borrow::Borrow<dyn VisKeyParts + 'a> for VisKey {
    fn borrow(&self) -> &(dyn VisKeyParts + 'a) {
        self
    }
}

impl std::hash::Hash for dyn VisKeyParts + '_ {
    fn hash<H: std::hash::Hasher>(&self, h: &mut H) {
        self.parts().hash(h);
    }
}

impl PartialEq for dyn VisKeyParts + '_ {
    fn eq(&self, other: &Self) -> bool {
        self.parts() == other.parts()
    }
}

impl Eq for dyn VisKeyParts + '_ {}

impl std::hash::Hash for VisKey {
    fn hash<H: std::hash::Hasher>(&self, h: &mut H) {
        self.parts().hash(h);
    }
}

impl PartialEq for VisKey {
    fn eq(&self, other: &Self) -> bool {
        self.parts() == other.parts()
    }
}

impl Eq for VisKey {}

struct VersionState {
    /// Incremented ONLY on global auth flushes (e.g. set_operator or non-SQLite backend).
    global_auth_ver: std::sync::atomic::AtomicU64,
    /// Incremented on every auth-mutating commit (used to prevent stale cache fills racing with revocations).
    auth_write_seq: std::sync::atomic::AtomicU64,
    /// Incremented ONLY on global perm flushes (org/policy/workspace/project deletion).
    perm_ver: std::sync::atomic::AtomicU64,
    /// Sharded per-user permission version counters so 1 user's scope change never flushes 999,999 others.
    user_perm_vers: Vec<std::sync::RwLock<std::collections::HashMap<String, u64>>>,
    /// Sharded per-conversation permission version counters.
    conv_perm_vers: Vec<std::sync::RwLock<std::collections::HashMap<String, u64>>>,
}

impl VersionState {
    fn new() -> Self {
        Self {
            global_auth_ver: std::sync::atomic::AtomicU64::new(0),
            auth_write_seq: std::sync::atomic::AtomicU64::new(0),
            perm_ver: std::sync::atomic::AtomicU64::new(0),
            user_perm_vers: (0..CACHE_SHARDS)
                .map(|_| std::sync::RwLock::new(std::collections::HashMap::new()))
                .collect(),
            conv_perm_vers: (0..CACHE_SHARDS)
                .map(|_| std::sync::RwLock::new(std::collections::HashMap::new()))
                .collect(),
        }
    }

    #[inline]
    fn user_perm_ver(&self, user_id: &str) -> u64 {
        let idx = shard_idx(user_id);
        self.user_perm_vers[idx]
            .read()
            .ok()
            .and_then(|g| g.get(user_id).copied())
            .unwrap_or(0)
    }

    fn bump_user_perm_ver(&self, user_id: &str) {
        let idx = shard_idx(user_id);
        if let Ok(mut g) = self.user_perm_vers[idx].write() {
            let e = g.entry(user_id.to_string()).or_insert(0);
            *e += 1;
        }
    }

    #[inline]
    fn conv_perm_ver(&self, conv_id: &str) -> u64 {
        let idx = shard_idx(conv_id);
        self.conv_perm_vers[idx]
            .read()
            .ok()
            .and_then(|g| g.get(conv_id).copied())
            .unwrap_or(0)
    }

    fn bump_conv_perm_ver(&self, conv_id: &str) {
        let idx = shard_idx(conv_id);
        if let Ok(mut g) = self.conv_perm_vers[idx].write() {
            let e = g.entry(conv_id.to_string()).or_insert(0);
            *e += 1;
        }
    }
}

struct StoreCaches {
    auth: Vec<std::sync::RwLock<std::collections::HashMap<[u8; 32], CachedAuth>>>,
    vis: Vec<std::sync::RwLock<VisShard>>,
    presence: Vec<std::sync::RwLock<PresenceShard>>,
    touches: Vec<std::sync::Mutex<std::collections::HashMap<String, TouchEntry>>>,
    touch_flushing: std::sync::atomic::AtomicBool,
}

impl StoreCaches {
    fn new() -> Self {
        Self {
            auth: (0..CACHE_SHARDS)
                .map(|_| std::sync::RwLock::new(std::collections::HashMap::new()))
                .collect(),
            vis: (0..CACHE_SHARDS)
                .map(|_| std::sync::RwLock::new(std::collections::HashMap::new()))
                .collect(),
            presence: (0..CACHE_SHARDS)
                .map(|_| std::sync::RwLock::new(std::collections::HashMap::new()))
                .collect(),
            touches: (0..CACHE_SHARDS)
                .map(|_| std::sync::Mutex::new(std::collections::HashMap::new()))
                .collect(),
            touch_flushing: std::sync::atomic::AtomicBool::new(false),
        }
    }
}

fn apply_dirty_info(
    versions: &VersionState,
    caches: &StoreCaches,
    events: &EventHub,
    dirty: DirtyInfo,
) {
    if dirty.global_auth {
        versions.auth_write_seq.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        versions.global_auth_ver.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    } else {
        if !dirty.revoked_token_hashes.is_empty() {
            versions.auth_write_seq.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let mut digests = Vec::with_capacity(dirty.revoked_token_hashes.len());
            for hex_hash in &dirty.revoked_token_hashes {
                if let Some(d) = crate::events::hex_to_digest(hex_hash) {
                    let idx = digest_shard(&d);
                    if let Ok(mut wg) = caches.auth[idx].write() {
                        wg.remove(&d);
                    }
                    digests.push(d);
                } else {
                    // Non-hex test hash (e.g. "h"): fall back safely to global auth bump.
                    versions.global_auth_ver.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                }
            }
            events.revoke_tokens(&digests);
        }
        if !dirty.evicted_token_hashes.is_empty() {
            versions.auth_write_seq.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            for hex_hash in &dirty.evicted_token_hashes {
                if let Some(d) = crate::events::hex_to_digest(hex_hash) {
                    let idx = digest_shard(&d);
                    if let Ok(mut wg) = caches.auth[idx].write() {
                        wg.remove(&d);
                    }
                } else {
                    versions.global_auth_ver.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                }
            }
        }
    }
    if dirty.global_perm {
        versions.perm_ver.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }
    for uid in &dirty.dirty_perm_users {
        versions.bump_user_perm_ver(uid);
    }
    for cid in &dirty.dirty_conversations {
        versions.bump_conv_perm_ver(cid);
    }
    if !dirty.membership_deltas.is_empty() || dirty.global_perm {
        events.apply_membership_deltas(&dirty.membership_deltas, dirty.global_perm);
    }
}

struct StoreInner {
    backend: Arc<dyn Backend>,
    db_pool: DbPool,
    events: Arc<EventHub>,
    health: Arc<crate::health::HealthBoard>,
    versions: Arc<VersionState>,
    caches: Arc<StoreCaches>,
}

/// Async front of a [`Backend`]: single-Arc handle (8 bytes, 1 atomic refcount on clone) backed
/// by dedicated DB worker threads with group-commit write batching and 1M-scale sharded caches.
#[derive(Clone)]
pub struct Store(Arc<StoreInner>);

impl Store {
    pub fn new(backend: Arc<dyn Backend>) -> Self {
        Self::with_readers(backend, 4)
    }

    pub fn with_readers(backend: Arc<dyn Backend>, reader_threads: usize) -> Self {
        let events = Arc::new(EventHub::new());
        let health = Arc::new(crate::health::HealthBoard::default());
        let versions = Arc::new(VersionState::new());
        let caches = Arc::new(StoreCaches::new());
        let db_pool = DbPool::new(
            reader_threads,
            backend.clone(),
            events.clone(),
            caches.clone(),
            versions.clone(),
        );
        Self(Arc::new(StoreInner {
            backend,
            db_pool,
            events,
            health,
            versions,
            caches,
        }))
    }

    pub fn auth_version(&self) -> u64 {
        self.0.versions.auth_write_seq.load(std::sync::atomic::Ordering::SeqCst)
    }

    pub(crate) fn global_auth_version(&self) -> u64 {
        self.0.versions.global_auth_ver.load(std::sync::atomic::Ordering::SeqCst)
    }

    pub fn perm_version(&self) -> u64 {
        self.0.versions.perm_ver.load(std::sync::atomic::Ordering::SeqCst)
    }

    pub(crate) fn user_perm_version(&self, user_id: &str) -> u64 {
        self.0.versions.user_perm_ver(user_id)
    }

    pub(crate) fn conv_perm_version(&self, conv_id: &str) -> u64 {
        self.0.versions.conv_perm_ver(conv_id)
    }

    /// Read transactions queued since the store opened.
    pub fn read_count(&self) -> u64 {
        self.0.db_pool.read_q.accepted.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Lock-free / read-locked peek of a cached token digest's expiry (0 DB reads).
    pub(crate) fn peek_digest_expires(&self, digest: &[u8; 32]) -> Option<i64> {
        let gver = self.global_auth_version();
        let idx = digest_shard(digest);
        let g = self.0.caches.auth[idx].read().ok()?;
        let e = g.get(digest)?;
        (e.auth_ver == gver).then_some(e.expires_at)
    }

    /// Fast-path liveness check for SSE keepalive ticks (0 SQLite queries, 0 allocations when valid).
    pub(crate) fn is_digest_live_fast(&self, digest: &[u8; 32], now: i64) -> bool {
        let gver = self.global_auth_version();
        let idx = digest_shard(digest);
        if let Ok(g) = self.0.caches.auth[idx].read() {
            if let Some(entry) = g.get(digest) {
                if entry.auth_ver == gver && entry.expires_at > now && !entry.caller.device_pending() {
                    let stale = now - entry.last_used_at > crate::service::TOKEN_TOUCH_MS;
                    if stale {
                        let caller = entry.caller.clone();
                        drop(g);
                        if let Ok(mut wg) = self.0.caches.auth[idx].write() {
                            if let Some(e) = wg.get_mut(digest) {
                                e.last_used_at = now;
                                e.expires_at = now + crate::service::TOKEN_TTL_MS;
                            }
                        }
                        self.enqueue_touch(&caller, now);
                    }
                    return true;
                }
            }
        }
        false
    }

    /// Authenticate a pre-hashed bearer token digest (32 bytes) using the 256-shard 1M+ cache.
    pub(crate) async fn authenticate_digest_cached(
        &self,
        digest: &[u8; 32],
    ) -> MiniResult<(Arc<crate::service::Caller>, bool, i64)> {
        let gver = self.global_auth_version();
        let wseq = self.auth_version();
        let now = mini_contract::now_ms();
        let idx = digest_shard(digest);
        if let Ok(g) = self.0.caches.auth[idx].read() {
            if let Some(entry) = g.get(digest) {
                if entry.auth_ver == gver && entry.expires_at > now {
                    let stale = now - entry.last_used_at > crate::service::TOKEN_TOUCH_MS;
                    let caller = entry.caller.clone();
                    let expires_at = entry.expires_at;
                    drop(g);
                    if stale {
                        if let Ok(mut wg) = self.0.caches.auth[idx].write() {
                            if let Some(e) = wg.get_mut(digest) {
                                e.last_used_at = now;
                                e.expires_at = now + crate::service::TOKEN_TTL_MS;
                            }
                        }
                        self.enqueue_touch(&caller, now);
                    }
                    return Ok((caller, stale, expires_at));
                }
            }
        }
        let hash_owned = hex::encode(digest);
        let (caller, stale, expires_at, last_used_at) = self
            .read(move |tx| crate::service::authenticate_hash(tx, &hash_owned))
            .await?;
        let caller = Arc::new(caller);
        if let Ok(mut wg) = self.0.caches.auth[idx].write() {
            // Fill only when no auth write landed since this lookup began. A revocation bumps the auth sequence and
            // then evicts its tokens under this shard's lock, so the check is made while holding that lock: made before
            // taking it, a revocation could land in between and this would put back the entry it had just evicted,
            // keeping a signed-out session signed in.
            if wseq == self.auth_version() && gver == self.global_auth_version() {
                if wg.len() >= AUTH_SHARD_MAX {
                    wg.retain(|_, e| e.auth_ver == gver && e.expires_at > now);
                    if wg.len() >= AUTH_SHARD_MAX {
                        // Evict half instead of catastrophic full-shard clear.
                        let mut drop_n = wg.len() / 2;
                        wg.retain(|_, _| {
                            if drop_n > 0 {
                                drop_n -= 1;
                                false
                            } else {
                                true
                            }
                        });
                    }
                }
                wg.insert(
                    *digest,
                    CachedAuth {
                        caller: caller.clone(),
                        expires_at: if stale { now + crate::service::TOKEN_TTL_MS } else { expires_at },
                        last_used_at: if stale { now } else { last_used_at },
                        auth_ver: gver,
                    },
                );
            }
        }
        if stale {
            self.enqueue_touch(&caller, now);
        }
        Ok((caller, stale, expires_at))
    }

    /// Authenticate a pre-hashed hex bearer token using the sharded cache.
    pub async fn authenticate_hash_cached(
        &self,
        token_hash: &str,
    ) -> MiniResult<(crate::service::Caller, bool, i64)> {
        if let Some(digest) = crate::events::hex_to_digest(token_hash) {
            let (caller, stale, exp) = self.authenticate_digest_cached(&digest).await?;
            return Ok(((*caller).clone(), stale, exp));
        }
        let hash_owned = token_hash.to_string();
        let (caller, stale, expires_at, _) = self
            .read(move |tx| crate::service::authenticate_hash(tx, &hash_owned))
            .await?;
        if stale {
            self.enqueue_touch(&caller, mini_contract::now_ms());
        }
        Ok((caller, stale, expires_at))
    }

    /// Authenticate a raw bearer token using the sharded cache + batched sliding expiry refresh.
    pub async fn authenticate_cached(
        &self,
        raw: &str,
    ) -> MiniResult<(crate::service::Caller, i64)> {
        if raw.is_empty() || raw.len() > 200 {
            return Err(MiniError::new(
                mini_contract::ErrorCode::Unauthenticated,
                "Sign in again: your session is missing or expired.",
            ));
        }
        let digest = crate::events::sha256_digest(raw);
        let (caller, _, expires_at) = self.authenticate_digest_cached(&digest).await?;
        Ok(((*caller).clone(), expires_at))
    }

    /// Check cached audience visibility for `(org_id, user_id, audience)` gated by granular versions.
    pub fn get_vis_cached(
        &self,
        org_id: &str,
        user_id: &str,
        audience: &crate::events::Audience,
    ) -> Option<bool> {
        let pver = self.perm_version();
        let uver = self.user_perm_version(user_id);
        let cver = match audience {
            crate::events::Audience::Conversation(cid) | crate::events::Audience::Message(cid, _) => {
                self.conv_perm_version(cid)
            }
            _ => 0,
        };
        let key = (org_id, user_id, audience);
        let idx = shard_idx(&key);
        let g = self.0.caches.vis[idx].read().ok()?;
        let &(cp, cu, cc, vis) = g.get(&key as &dyn VisKeyParts)?;
        (cp == pver && cu == uver && cc == cver).then_some(vis)
    }

    pub fn put_vis_cached(
        &self,
        org_id: &str,
        user_id: &str,
        audience: crate::events::Audience,
        ver: u64,
        visible: bool,
    ) {
        if ver != self.perm_version() {
            return;
        }
        let uver = self.user_perm_version(user_id);
        let cver = match &audience {
            crate::events::Audience::Conversation(cid) | crate::events::Audience::Message(cid, _) => {
                self.conv_perm_version(cid)
            }
            _ => 0,
        };
        let idx = shard_idx(&(org_id, user_id, &audience));
        let key = VisKey { org: org_id.to_string(), user: user_id.to_string(), audience };
        if let Ok(mut wg) = self.0.caches.vis[idx].write() {
            if wg.len() >= VIS_SHARD_MAX {
                wg.retain(|_, (v, _, _, _)| *v == ver);
                if wg.len() >= VIS_SHARD_MAX {
                    let mut drop_n = wg.len() / 2;
                    wg.retain(|_, _| {
                        if drop_n > 0 {
                            drop_n -= 1;
                            false
                        } else {
                            true
                        }
                    });
                }
            }
            wg.insert(key, (ver, uver, cver, visible));
        }
    }

    /// Cached collab presence access lookup (0 SQLite reads on cursor/drag heartbeats!).
    pub fn get_presence_access(
        &self,
        org: &str,
        scope_kind: &str,
        scope_id: &str,
        user_id: &str,
    ) -> Option<CachedCollabPresenceAccess> {
        let pver = self.perm_version();
        let uver = self.user_perm_version(user_id);
        let key = (org.to_string(), scope_kind.to_string(), scope_id.to_string(), user_id.to_string());
        let idx = shard_idx(&key);
        let g = self.0.caches.presence[idx].read().ok()?;
        let entry = g.get(&key)?;
        (entry.perm_ver == pver && entry.user_perm_ver == uver).then(|| entry.clone())
    }

    pub fn put_presence_access(
        &self,
        org: &str,
        scope_kind: &str,
        scope_id: &str,
        user_id: &str,
        access: CachedCollabPresenceAccess,
    ) {
        let pver = access.perm_ver;
        if pver != self.perm_version() || access.user_perm_ver != self.user_perm_version(user_id) {
            return;
        }
        let key = (org.to_string(), scope_kind.to_string(), scope_id.to_string(), user_id.to_string());
        let idx = shard_idx(&key);
        if let Ok(mut wg) = self.0.caches.presence[idx].write() {
            if wg.len() >= PRESENCE_SHARD_MAX {
                wg.retain(|_, e| e.perm_ver == pver);
                if wg.len() >= PRESENCE_SHARD_MAX {
                    wg.clear();
                }
            }
            wg.insert(key, access);
        }
    }

    /// Enqueue a sliding-expiry touch to be flushed in a single batched write transaction,
    /// eliminating per-request writer contention across 1M+ connected Minis.
    pub fn enqueue_touch(&self, caller: &crate::service::Caller, now: i64) {
        let idx = shard_idx(&caller.token_id);
        {
            let mut g = self.0.caches.touches[idx]
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            g.insert(
                caller.token_id.clone(),
                TouchEntry {
                    device_id: caller.device_id.clone(),
                    at: now,
                },
            );
        }
        if self
            .0
            .caches
            .touch_flushing
            .compare_exchange(
                false,
                true,
                std::sync::atomic::Ordering::AcqRel,
                std::sync::atomic::Ordering::Acquire,
            )
            .is_ok()
        {
            let store = self.clone();
            if let Ok(handle) = tokio::runtime::Handle::try_current() {
                handle.spawn(async move {
                    loop {
                        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                        let mut batch = Vec::new();
                        for shard in &store.0.caches.touches {
                            let mut g = shard.lock().unwrap_or_else(|e| e.into_inner());
                            if !g.is_empty() {
                                for (token_id, entry) in g.drain() {
                                    batch.push((token_id, entry));
                                }
                            }
                        }
                        if !batch.is_empty() {
                            for chunk in batch.chunks(2000) {
                                let items: Vec<(String, Option<String>, i64)> = chunk
                                    .iter()
                                    .map(|(tid, e)| (tid.clone(), e.device_id.clone(), e.at))
                                    .collect();
                                let _ = store
                                    .write(move |tx| {
                                        for (tid, dev, at) in items {
                                            let _ = tx.touch_token(
                                                &tid,
                                                at,
                                                at + crate::service::TOKEN_TTL_MS,
                                            );
                                            if let Some(d) = dev {
                                                let _ = tx.touch_device(&d, at);
                                            }
                                        }
                                        Ok(())
                                    })
                                    .await;
                            }
                        }
                        store
                            .0
                            .caches
                            .touch_flushing
                            .store(false, std::sync::atomic::Ordering::Release);
                        let any_left = store.0.caches.touches.iter().any(|s| {
                            !s.lock().unwrap_or_else(|e| e.into_inner()).is_empty()
                        });
                        if !any_left
                            || store
                                .0
                                .caches
                                .touch_flushing
                                .compare_exchange(
                                    false,
                                    true,
                                    std::sync::atomic::Ordering::AcqRel,
                                    std::sync::atomic::Ordering::Acquire,
                                )
                                .is_err()
                        {
                            break;
                        }
                    }
                });
            } else {
                self.0
                    .caches
                    .touch_flushing
                    .store(false, std::sync::atomic::Ordering::Release);
            }
        }
    }

    /// What the portal has seen of its live parts (`GET /admin/health`).
    pub fn health(&self) -> &Arc<crate::health::HealthBoard> {
        &self.0.health
    }

    /// The real-time event hub for this store.
    pub fn events(&self) -> &Arc<EventHub> {
        &self.0.events
    }

    /// Read-only (deferred) transaction.
    pub async fn read<T, F>(&self, f: F) -> MiniResult<T>
    where
        T: Send + 'static,
        F: FnOnce(&mut dyn Tx) -> MiniResult<T> + Send + 'static,
    {
        let backend = self.0.backend.clone();
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.0.db_pool.read_q.push(Box::new(move || {
            let res = backend_run(&*backend, false, f).map(|(out, _, _)| out);
            let _ = tx.send(res);
        }))?;
        rx.await
            .map_err(|_| MiniError::internal("database worker cancelled"))?
    }

    /// Write (immediate) transaction; everything inside commits or rolls back together.
    pub async fn write<T, F>(&self, f: F) -> MiniResult<T>
    where
        T: Send + 'static,
        F: FnOnce(&mut dyn Tx) -> MiniResult<T> + Send + 'static,
    {
        self.write_after_commit(f, |_, out| out).await
    }

    /// On a successful commit, run `after_commit` on the write worker after publishing audit events
    /// and before sending the result. Dropping an already queued write's future leaves its callback in place.
    pub(crate) async fn write_after_commit<T, U, F, C>(&self, f: F, after_commit: C) -> MiniResult<U>
    where
        T: Send + 'static,
        U: Send + 'static,
        F: FnOnce(&mut dyn Tx) -> MiniResult<T> + Send + 'static,
        C: FnOnce(&EventHub, T) -> U + Send + 'static,
    {
        let hub = self.0.events.clone();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let out_slot: Arc<std::sync::Mutex<Option<T>>> = Arc::new(std::sync::Mutex::new(None));
        let out_write = out_slot.clone();
        let mut f = Some(f);
        let run: WriteJob = Box::new(move |db| {
            let func = f
                .take()
                .ok_or_else(|| MiniError::internal("transaction closure ran twice"))?;
            let val = func(db)?;
            *out_write.lock().unwrap_or_else(|e| e.into_inner()) = Some(val);
            Ok(())
        });
        let finish: Box<dyn FnOnce(MiniResult<()>) + Send + 'static> = Box::new(move |res| {
            let mapped = res.and_then(|()| {
                let val = out_slot
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .take()
                    .ok_or_else(|| MiniError::internal("transaction produced no result"))?;
                Ok(after_commit(&hub, val))
            });
            let _ = tx.send(mapped);
        });
        self.0.db_pool.write_q.push(QueuedWrite { run, finish })?;
        rx.await
            .map_err(|_| MiniError::internal("database worker cancelled"))?
    }

    /// Synchronous variant for use inside blocking code.
    pub fn write_blocking<T, F>(&self, f: F) -> MiniResult<T>
    where
        F: FnOnce(&mut dyn Tx) -> MiniResult<T>,
    {
        let (out, audit, dirty) = backend_run(&*self.0.backend, true, f)?;
        apply_dirty_info(&self.0.versions, &self.0.caches, &self.0.events, dirty);
        self.0.events.publish_audit(&audit);
        Ok(out)
    }
}

/// Runs `f` in one transaction. The audit rows it wrote are returned only when the transaction committed.
fn backend_run<T, F>(
    backend: &dyn Backend,
    write: bool,
    f: F,
) -> MiniResult<(T, Vec<AuditRow>, DirtyInfo)>
where
    F: FnOnce(&mut dyn Tx) -> MiniResult<T>,
{
    let mut f = Some(f);
    let mut out = None;
    let mut audit = Vec::new();
    let mut dirty = DirtyInfo::default();
    backend.run(write, &mut |tx| {
        let f = f
            .take()
            .ok_or_else(|| MiniError::internal("transaction closure ran twice"))?;
        out = Some(f(tx)?);
        audit = tx.take_audit_log();
        dirty = tx.take_dirty_info();
        Ok(())
    })?;
    let out = out.ok_or_else(|| MiniError::internal("transaction produced no result"))?;
    Ok((out, audit, dirty))
}
