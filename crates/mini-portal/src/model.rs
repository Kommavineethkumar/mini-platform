//! Portal records and enums. JSON is camelCase (docs/PORTAL_API.md).

use mini_contract::{MiniError, MiniResult, ScopeKind};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::borrow::Cow;

macro_rules! str_enum {
    ($(#[$m:meta])* $name:ident { $($var:ident => $s:literal),* $(,)? }) => {
        $(#[$m])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
        pub enum $name { $( #[serde(rename = $s)] $var ),* }
        impl $name {
            pub const ALL: &'static [$name] = &[$($name::$var),*];
            pub fn as_str(self) -> &'static str { match self { $(Self::$var => $s),* } }
            pub fn parse(s: &str) -> MiniResult<Self> {
                match s {
                    $($s => Ok(Self::$var),)*
                    _ => Err(MiniError::invalid(format!(concat!("unknown ", stringify!($name), " '{}'"), s))),
                }
            }
        }
        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { f.write_str(self.as_str()) }
        }
    };
}

str_enum!(
    /// Org role (PA4 matrix). Ordered from most to least privileged.
    OrgRole { Owner => "owner", Admin => "admin", Approver => "approver", Developer => "developer", Member => "member", Guest => "guest" }
);
impl OrgRole {
    /// Higher is more privileged.
    pub fn rank(self) -> u8 {
        match self {
            OrgRole::Owner => 5,
            OrgRole::Admin => 4,
            OrgRole::Approver => 3,
            OrgRole::Developer => 2,
            OrgRole::Member => 1,
            OrgRole::Guest => 0,
        }
    }
    pub fn is_admin(self) -> bool {
        matches!(self, OrgRole::Owner | OrgRole::Admin)
    }
}
str_enum!(MemberStatus { Active => "active", Offboarding => "offboarding", Removed => "removed" });
str_enum!(
    /// Workspace role. `viewer` is read-only: sees the workspace, its board, snapshots and collab rooms, changes nothing.
    WsRole { Admin => "admin", Member => "member", Viewer => "viewer" }
);
str_enum!(
    /// Project role. `viewer` is read-only, like the workspace one.
    ProjectRole { Manager => "manager", Member => "member", Viewer => "viewer" }
);
str_enum!(ProjectStatus { Planned => "planned", Active => "active", AtRisk => "at_risk", Paused => "paused", Completed => "completed", Archived => "archived" });
str_enum!(MilestoneStatus { Open => "open", Closed => "closed" });
str_enum!(ProjectHealth { OnTrack => "on_track", AtRisk => "at_risk", OffTrack => "off_track" });
str_enum!(ListingStatus { Pending => "pending", Approved => "approved", Rejected => "rejected", Blocked => "blocked", Withdrawn => "withdrawn" });
str_enum!(Availability { Available => "available", Required => "required" });
str_enum!(DeviceStatus { Pending => "pending", Approved => "approved", Revoked => "revoked" });
str_enum!(TokenKind { Session => "session", Device => "device" });
str_enum!(
    /// Policy areas. `publishing` is a portal extension (approver may approve org listings, publish role floor).
    PolicyArea { Agent => "agent", Browser => "browser", Data => "data", Models => "models", Devices => "devices", Publishing => "publishing", Dashboard => "dashboard", Background => "background", Topbar => "topbar", Services => "services", Notifications => "notifications", Apps => "apps" }
);
str_enum!(AgentRequestStatus { Pending => "pending", Allowed => "allowed", Denied => "denied", Expired => "expired" });
str_enum!(Risk { Low => "low", Medium => "medium", High => "high" });

pub fn scope_str(k: ScopeKind) -> &'static str {
    match k {
        ScopeKind::User => "user",
        ScopeKind::Project => "project",
        ScopeKind::Workspace => "workspace",
        ScopeKind::Org => "org",
        ScopeKind::Public => "public",
    }
}
pub fn parse_scope(s: &str) -> MiniResult<ScopeKind> {
    Ok(match s {
        "user" => ScopeKind::User,
        "project" => ScopeKind::Project,
        "workspace" => ScopeKind::Workspace,
        "org" => ScopeKind::Org,
        "public" => ScopeKind::Public,
        _ => return Err(MiniError::invalid(format!("unknown scope kind '{s}'"))),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: String,
    pub email: String,
    pub name: String,
    pub is_operator: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct TokenRow {
    pub id: String,
    pub user_id: String,
    pub device_id: Option<String>,
    pub kind: TokenKind,
    pub created_at: i64,
    pub expires_at: i64,
    pub last_used_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub user_id: String,
    pub name: String,
    pub os: String,
    pub mini_version: String,
    pub status: DeviceStatus,
    pub created_at: i64,
    pub last_seen_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Org {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub logo_svg: Option<String>,
    pub color: Option<String>,
    pub created_at: i64,
    pub created_by: String,
    /// Whether colleagues see and assign each other's bots: `None` follows the portal's default (`service::bots::shared`).
    pub shared_bots: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrgMember {
    pub org_id: String,
    pub user_id: String,
    pub role: OrgRole,
    pub status: MemberStatus,
    pub joined_at: i64,
    pub offboard_at: Option<i64>,
    pub transfer_to: Option<String>,
    /// Job title, at most 80 characters.
    pub title: Option<String>,
    /// Who this person reports to: an active member of the same org, never forming a cycle.
    pub manager_user_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub org_id: String,
    pub slug: String,
    pub name: String,
    /// A workspace is the team (docs/design/company-and-federation.md § 1): what it does, and who leads it.
    pub description: String,
    /// A member of the workspace; cleared when they leave it.
    pub lead_user_id: Option<String>,
    pub created_at: i64,
    pub created_by: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub workspace_id: String,
    /// Derived from the workspace (not stored on the row).
    pub org_id: String,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub status: ProjectStatus,
    pub target_date: Option<String>,
    pub lead_user_id: Option<String>,
    pub health: Option<ProjectHealth>,
    pub created_at: i64,
    pub created_by: String,
}

#[derive(Debug, Clone)]
pub struct Milestone {
    pub id: String,
    pub org_id: String,
    pub workspace_id: String,
    pub project_id: Option<String>,
    pub title: String,
    pub description: String,
    pub due_date: Option<String>,
    pub status: MilestoneStatus,
    pub created_by: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct ProjectUpdate {
    pub id: String,
    pub project_id: String,
    pub org_id: String,
    pub workspace_id: String,
    pub author_id: String,
    pub health: ProjectHealth,
    pub title: Option<String>,
    pub body: String,
    pub created_at: i64,
}

str_enum!(
    /// Where a decision version stands. A version is written `suggested` and changes at most once, to `approved` or
    /// `declined`; nothing else about it is ever edited (see `service::decisions`).
    DecisionStatus { Suggested => "suggested", Approved => "approved", Declined => "declined" }
);
str_enum!(
    /// What a decision version links to: shared evidence (`decision_versions.evidence_json`) or reviewed work
    /// (`decision_refs.ref_kind`).
    DecisionLinkKind { Task => "task", Snapshot => "snapshot" }
);

/// One piece of evidence a decision version cites. Kept as written; whether a reader may still open it is decided on read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecisionEvidence {
    pub kind: DecisionLinkKind,
    pub id: String,
}

/// One append-only version of a decision record. The decision itself is an ordinary task labelled "Decision"; its versions
/// carry the owner, outcome and rationale. The current decision is the highest `approved` version.
#[derive(Debug, Clone)]
pub struct DecisionVersion {
    pub task_id: String,
    /// 1, 2, 3… per task, in the order versions were written.
    pub version: i64,
    /// The approved version this one was written against (None when there was none yet).
    pub base_version: Option<i64>,
    pub status: DecisionStatus,
    pub owner_id: String,
    pub outcome: String,
    pub rationale: String,
    pub evidence: Vec<DecisionEvidence>,
    /// `YYYY-MM-DD`, as the writer gave it.
    pub review_date: Option<String>,
    pub created_by: String,
    pub created_at: i64,
    /// Who approved or declined it, and when.
    pub decided_by: Option<String>,
    pub decided_at: Option<i64>,
}

/// A piece of work (a task or a shared artifact) reviewed under a given decision version. Append-only: a second review
/// under a later version adds a row; the latest row is the version that applied the last time the work was reviewed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecisionRef {
    pub decision_task_id: String,
    pub ref_kind: DecisionLinkKind,
    pub ref_id: String,
    pub version: i64,
    pub created_by: String,
    pub created_at: i64,
}

/// Which membership table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MemberScope {
    Workspace,
    Project,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeMember {
    pub user_id: String,
    pub email: String,
    pub name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invite {
    pub id: String,
    pub org_id: String,
    pub email: String,
    pub role: OrgRole,
    pub workspace_ids: Vec<String>,
    /// Projects joined as `member` on acceptance.
    pub project_ids: Vec<String>,
    pub message: Option<String>,
    pub created_by: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub accepted_at: Option<i64>,
    pub accepted_by: Option<String>,
    pub revoked_at: Option<i64>,
}
impl Invite {
    pub fn state(&self, now: i64) -> &'static str {
        if self.revoked_at.is_some() {
            "revoked"
        } else if self.accepted_at.is_some() {
            "accepted"
        } else if self.expires_at <= now {
            "expired"
        } else {
            "pending"
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Package {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub icon_svg: Option<String>,
    pub publisher_user_id: String,
    pub publisher_org_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageVersion {
    pub package_id: String,
    pub version: String,
    pub manifest: Value,
    pub sha256: String,
    pub size: i64,
    #[serde(skip)]
    pub blob_key: String,
    pub scan: Value,
    pub created_by: String,
    pub created_at: i64,
    /// Set by the portal operator only: the version is blocked in every scope (`blockedAt` is
    /// public; who did it is in the audit log). Scoped blocks live on the listing instead.
    #[serde(default)]
    pub blocked_at: Option<i64>,
    #[serde(skip)]
    pub blocked_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub id: String,
    pub package_id: String,
    pub version: String,
    pub scope_kind: ScopeKind,
    pub scope_id: Option<String>,
    /// Org the scope belongs to (denormalized for queues and counts). `None` for user/public.
    pub org_id: Option<String>,
    pub availability: Availability,
    pub status: ListingStatus,
    pub requested_by: String,
    pub requested_at: i64,
    pub decided_by: Option<String>,
    pub decided_at: Option<i64>,
    pub note: Option<String>,
    /// The people of the workspace or project it is for, by user id. `None`: everyone who can see the scope.
    pub people: Option<Vec<String>>,
}

str_enum!(
    /// What an inbox row about a shared app says (docs/design/builder-share.md): someone shared one with the reader, someone
    /// asks the reader to let one be shared, or the reader's own request was answered.
    ListingNoticeKind { Shared => "app_shared", Review => "app_review", Decided => "app_decided" }
);

str_enum!(
    /// What a staged rollout stages. Only `app` (a catalog package) has a catalog to gate today; `kit` is reserved for team
    /// workspace kits (Prompt 26), which plug in by matching on the subject in `service::rollouts`.
    RolloutSubjectKind { App => "app", Kit => "kit" }
);
str_enum!(
    /// Where a staged rollout is (docs/design/staged-rollout.md § Stages).
    /// `pilot`: offered to the pilot workspaces only. `paused`: offered to no one new; installs stay. `broad`: offered to
    /// everyone in the org. `stopped`: withdrawn for good, installs stay. `rolledBack`: withdrawn, and pilot hosts go back to
    /// `fromVersion` with their data.
    RolloutStage { Pilot => "pilot", Paused => "paused", Broad => "broad", Stopped => "stopped", RolledBack => "rolledBack" }
);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RolloutSubject {
    pub kind: RolloutSubjectKind,
    /// For `app`: the package id.
    pub id: String,
}

str_enum!(
    /// Versions of collaborative operations that a pilot can explicitly check on its Portal.
    RolloutPortalCapability { CanvasWorkshopPublicationV1 => "canvasWorkshopPublicationV1", BrowserPacketRevisionsV1 => "browserPacketRevisionsV1" }
);
str_enum!(
    /// Result observed by a workspace's pilot tester, not inferred from the server version.
    RolloutPortalStatus { Supported => "supported", Unsupported => "unsupported" }
);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RolloutPortalObservation {
    pub capability: RolloutPortalCapability,
    pub status: RolloutPortalStatus,
    pub portal_version: String,
}

/// A pilot workspace's report on the new version.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RolloutCheck {
    pub workspace_id: String,
    pub by: String,
    pub ok: bool,
    pub note: Option<String>,
    pub at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub portal_observation: Option<RolloutPortalObservation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RolloutEvent {
    pub stage: RolloutStage,
    pub by: String,
    pub at: i64,
    pub note: Option<String>,
}

/// An org's staged rollout of one version of one subject.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Rollout {
    pub id: String,
    pub org_id: String,
    pub subject: RolloutSubject,
    /// The version everyone else keeps, and where a rollback goes. `None`: the subject is new to the org.
    pub from_version: Option<String>,
    pub to_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub portal_requirement: Option<RolloutPortalCapability>,
    pub pilot_workspaces: Vec<String>,
    pub stage: RolloutStage,
    pub checks: Vec<RolloutCheck>,
    pub history: Vec<RolloutEvent>,
    pub created_by: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TemplateItem {
    pub package_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default)]
    pub required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    pub id: String,
    pub org_id: String,
    /// `org` or `workspace`.
    pub scope_kind: ScopeKind,
    pub scope_id: String,
    pub name: String,
    pub items: Vec<TemplateItem>,
    pub updated_by: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Policy {
    pub id: String,
    pub org_id: String,
    pub area: PolicyArea,
    pub version: i64,
    pub json: Value,
    pub published_by: String,
    pub published_at: i64,
    pub is_draft: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRequest {
    pub id: String,
    pub org_id: String,
    pub user_id: String,
    pub summary: String,
    pub detail: Value,
    pub risk: Risk,
    pub status: AgentRequestStatus,
    /// `admin` (owner/admin) or `approver` (owner/admin/approver).
    pub routed_to_role: String,
    pub decided_by: Option<String>,
    pub decided_at: Option<i64>,
    pub note: Option<String>,
    pub created_at: i64,
    pub expires_at: i64,
    /// What an `allowed` decision covers on the person's Mac (TRUST-SPEC.md 5.11, row 12): `once` (this one request) or
    /// `task` (the rest of the task the request belongs to, where the Mac's card offered a task yes). `None` for a request
    /// decided before the Portal kept this, which the Mac reads as once. An admin's decision never makes a lasting rule (T7).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_for: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditRow {
    pub id: String,
    pub org_id: Option<String>,
    pub actor_user_id: Option<String>,
    /// user | agent | system
    pub actor_kind: String,
    pub action: String,
    pub target_kind: String,
    pub target_id: String,
    pub detail: Value,
    pub at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct AuditQuery {
    pub org_id: Option<String>,
    pub actor: Option<String>,
    pub action: Option<String>,
    pub target: Option<String>,
    pub since: Option<i64>,
    pub limit: i64,
}

/// One level of an app's organisation configuration (docs/PORTAL_API.md § App configuration).
/// `level` is `org`, `workspace` or `project`; `scope_id` is that org, workspace or project id.
#[derive(Debug, Clone)]
pub struct AppConfigRow {
    pub id: String,
    pub org_id: String,
    pub app_id: String,
    pub level: String,
    pub scope_id: String,
    pub values: serde_json::Map<String, Value>,
    pub updated_by: String,
    pub updated_at: i64,
}

/// One published version of a team skill (docs/PORTAL_API.md § Team skills).
#[derive(Debug, Clone)]
pub struct SkillRow {
    pub org_id: String,
    pub name: String,
    pub version: i64,
    pub description: String,
    pub body: String,
    pub created_by: String,
    pub created_at: i64,
    pub retracted_at: Option<i64>,
}

/// One published version of a workspace kit (docs/PORTAL_API.md § Workspace kits). `body` is the validated kit JSON.
#[derive(Debug, Clone)]
pub struct KitRow {
    pub org_id: String,
    pub name: String,
    pub version: i64,
    pub description: String,
    pub body: String,
    pub created_by: String,
    pub created_at: i64,
    pub retracted_at: Option<i64>,
}

/// One joint run (Prompt 58): the validated `joint_run::JointRun` as JSON, plus the columns the portal looks it up by.
#[derive(Debug, Clone)]
pub struct JointRunRow {
    pub org_id: String,
    pub id: String,
    pub work_order_id: String,
    pub state: String,
    pub body: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// One boundary release (Prompt 52): the `service::boundary_release::Release` as JSON, plus the columns the portal
/// looks it up by. `state` is what was last stored (parked, published or stopped); expiry is worked out on reading.
#[derive(Debug, Clone)]
pub struct BoundaryReleaseRow {
    pub org_id: String,
    pub id: String,
    pub work_order_id: String,
    pub state: String,
    pub body: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// One evidence grant (Prompt 54): the `service::evidence_grant::Grant` as JSON, plus the columns the portal looks
/// it up by. `state` is what was last stored (active or revoked); expiry is worked out on reading.
#[derive(Debug, Clone)]
pub struct EvidenceGrantRow {
    pub org_id: String,
    pub id: String,
    pub work_order_id: String,
    pub state: String,
    pub body: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// What a work order is to hand over and whether it was accepted (Prompt 55): the `service::deliverable::Deliverable`
/// as JSON, one per work order. `state` is the last thing stored: proposed, agreed, submitted, rejected,
/// revision_requested or accepted.
#[derive(Debug, Clone)]
pub struct DeliverableRow {
    pub org_id: String,
    pub id: String,
    pub work_order_id: String,
    pub state: String,
    pub body: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct ScopedSkillRow {
    pub org_id: String,
    pub scope_kind: String,
    pub scope_id: String,
    pub name: String,
    pub version: i64,
    pub description: String,
    pub body: String,
    pub created_by: String,
    pub created_at: i64,
    pub retracted_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct WebhookRow {
    pub id: String, pub org_id: String, pub url: String, pub description: String, pub secret: String, pub events: Vec<String>,
    pub enabled: bool, pub created_by: String, pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct WebhookDeliveryRow {
    pub id: String, pub webhook_id: String, pub org_id: String, pub event_action: String,
    pub payload: Value, pub signature: String, pub status: String, pub attempts: i64,
    pub last_error: Option<String>, pub created_at: i64, pub delivered_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct WebhookDispatch {
    pub url: String,
    pub delivery: WebhookDeliveryRow,
}

#[derive(Debug, Clone)]
pub struct AccessReviewRow {
    pub id: String, pub org_id: String, pub scope_kind: String, pub scope_id: String,
    pub title: String, pub status: String, pub due_at: Option<i64>, pub created_by: String,
    pub created_at: i64, pub closed_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct AccessReviewItemRow {
    pub review_id: String, pub user_id: String, pub role_snapshot: String, pub decision: String,
    pub reviewer_id: Option<String>, pub note: Option<String>, pub decided_at: Option<i64>,
}

/// Why someone no longer sees a project or workspace: written when they are removed from it, read back only by them.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessNotice {
    pub id: String,
    pub user_id: String,
    pub org_id: String,
    /// `project` or `workspace`.
    pub scope_kind: String,
    pub scope_id: String,
    /// The name when it happened: a later rename does not change what they were told.
    pub scope_name: String,
    pub removed_by: Option<String>,
    /// How: `members` (a member list change) or `access_review`.
    pub via: String,
    pub at: i64,
}

#[derive(Debug, Clone)]
pub struct SsoRow {
    pub org_id: String,
    pub issuer_url: String,
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub client_id: String,
    pub client_secret: String,
    pub scopes: String,
    pub default_role: String,
    pub allow_jit: bool,
    pub enabled: bool,
    pub updated_by: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct UserIdentityRow {
    pub org_id: String,
    pub provider_issuer: String,
    pub subject: String,
    pub user_id: String,
    pub email: String,
    pub created_at: i64,
}

/// A custom board template an org admin saved from a board's setup.
#[derive(Debug, Clone)]
pub struct BoardTemplateRow {
    pub id: String,
    pub org_id: String,
    pub name: String,
    pub description: String,
    /// `{columns, fields, cardFields}`.
    pub config: Value,
    pub created_by: String,
    pub created_at: i64,
}

/// A shared read-only snapshot (docs/design/portal-realtime-and-gateway.md § Shared snapshots). Only the
/// SHA-256 of the link token is stored.
#[derive(Debug, Clone)]
pub struct SnapshotRow {
    pub id: String,
    pub org_id: String,
    pub token_hash: String,
    pub title: String,
    /// conversation | run | note | report
    pub kind: String,
    pub content: String,
    /// org | link
    pub visibility: String,
    pub workspace_id: Option<String>,
    pub project_id: Option<String>,
    pub created_by: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub revoked_at: Option<i64>,
    pub revoked_by: Option<String>,
    /// Pinned to its project's home (project-scoped snapshots only): when, and by whom.
    pub pinned_at: Option<i64>,
    pub pinned_by: Option<String>,
    /// 1 for everything shared once. Only an organisation page (`kind` `page`) is ever changed, and each change adds one.
    pub revision: i64,
    pub updated_at: Option<i64>,
    pub updated_by: Option<String>,
}

str_enum!(
    /// Where a cross-team work order stands. `Submitted` and `Clarifying` still wait on the receiving team's lead, and
    /// are the only states the requester can withdraw from; the rest are settled or in the receiving team's hands.
    WorkOrderStatus {
        Submitted => "submitted", Clarifying => "clarifying", Accepted => "accepted",
        Declined => "declined", Withdrawn => "withdrawn", Delivered => "delivered"
    }
);
impl WorkOrderStatus {
    /// Still waiting on the receiving team's decision.
    pub fn is_open(self) -> bool {
        matches!(self, Self::Submitted | Self::Clarifying)
    }
}

/// A link one side chose to show the other on a work order. Nothing else of either workspace travels with it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkOrderLink {
    pub label: String,
    pub url: String,
}

/// One step in a work order's life, kept so both teams read the same trail.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkOrderEvent {
    pub at: i64,
    /// User id of whoever took the step.
    pub by: String,
    /// submit | clarify | answer | accept | decline | withdraw | deliver
    pub action: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// What the receiving team hands back: a summary and the links it chose to share, never its board or chats.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkOrderResult {
    pub summary: String,
    #[serde(default)]
    pub links: Vec<WorkOrderLink>,
    pub delivered_by: String,
    pub delivered_at: i64,
}

/// Work one team (a workspace) asks of another in the same org, without either joining the other's workspace.
#[derive(Debug, Clone)]
pub struct WorkOrderRow {
    pub id: String,
    pub org_id: String,
    pub from_workspace_id: String,
    pub to_workspace_id: String,
    pub requested_by: String,
    /// The requester's own key for this request: sending it again returns the first order instead of a second.
    pub dedupe_key: String,
    pub objective: String,
    pub acceptance: String,
    pub links: Vec<WorkOrderLink>,
    pub status: WorkOrderStatus,
    pub decided_by: Option<String>,
    pub decided_at: Option<i64>,
    /// The receiving team's accountable person, named when the order is accepted.
    pub owner_user_id: Option<String>,
    /// The registered Agent that person may use for it, if any.
    pub bot_id: Option<String>,
    pub result: Option<WorkOrderResult>,
    pub history: Vec<WorkOrderEvent>,
    pub created_at: i64,
    pub updated_at: i64,
}

str_enum!(
    /// Where a person-to-person handoff of a parked Agent run stands. Only `offered` can change, and only once.
    HandoffStatus {
        Offered => "offered", Accepted => "accepted", Declined => "declined", Withdrawn => "withdrawn", Expired => "expired"
    }
);

/// An offer to hand one parked, test-only Agent run to a project teammate (`service::handoffs`). The run itself stays on
/// its owner's machine; this row carries only what the teammate may see: completed steps, references to Portal
/// snapshots as evidence, the unsatisfied decision and the remaining steps. The JSON columns hold validated arrays.
/// Rows are never deleted while the project exists: the decided ones are the run's change-of-owner trail.
#[derive(Debug, Clone)]
pub struct HandoffRow {
    pub id: String,
    pub org_id: String,
    pub project_id: String,
    /// The Agent's own id for the run; opaque to the Portal.
    pub run_id: String,
    pub from_user_id: String,
    pub to_user_id: String,
    pub status: HandoffStatus,
    /// Bumped by every transition; a transition names the version it saw (compare-and-set).
    pub version: i64,
    pub title: String,
    pub summary: String,
    pub completed_steps: Value,
    pub evidence: Value,
    pub decision: Value,
    pub next_steps: Value,
    /// The teammate's answer to the decision when they accepted (`None`: left open).
    pub choice: Option<String>,
    /// The step the teammate said they continue with when they accepted.
    pub continue_step: Option<String>,
    /// Why the teammate declined or the owner withdrew.
    pub reason: Option<String>,
    pub created_at: i64,
    /// An offer still `offered` at this time is `expired` by the sweep.
    pub expires_at: i64,
    pub decided_at: Option<i64>,
    /// `None` until decided, and for an offer that expired.
    pub decided_by: Option<String>,
}

/// Recipient successor with a separate one-time dispatch reservation and optional text result.
pub struct HandoffPreparation {
    pub id: String,
    pub handoff_id: String,
    pub request_id: String,
    pub instruction: String,
    pub prepared_at: i64,
    pub canceled_at: Option<i64>,
    pub dispatch_id: Option<String>,
    pub started_at: Option<i64>,
    pub finished_at: Option<i64>,
    pub output: Option<String>,
}


/// The outcome of a handoff transition, written in one compare-and-set.
#[derive(Debug, Clone)]
pub struct HandoffDecision<'a> {
    pub id: &'a str,
    pub expected_version: i64,
    pub status: HandoffStatus,
    pub decided_by: &'a str,
    pub decided_at: i64,
    pub choice: Option<&'a str>,
    pub continue_step: Option<&'a str>,
    pub reason: Option<&'a str>,
}

/// The org model gateway settings. `config` holds the provider secrets, so it is never serialized to a client as is
/// (see `service::gateway`).
#[derive(Debug, Clone)]
pub struct GatewayConfigRow {
    pub org_id: String,
    pub config: Value,
    pub updated_by: String,
    pub updated_at: i64,
}

/// Summed gateway usage.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct UsageTotals {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cost_micros: i64,
    pub requests: i64,
}

/// Which ledger rows to sum: one month (`YYYY-MM`), optionally one day (`YYYY-MM-DD`), workspace (`""` = none) and user.
#[derive(Debug, Clone, Default)]
pub struct UsageFilter {
    pub month_ym: String,
    pub day_ymd: Option<String>,
    pub workspace_id: Option<String>,
    pub user_id: Option<String>,
}

/// One request the model gateway decided on (`org_gateway_requests`): who, which workspace and model, what was decided and why,
/// and what it cost once settled. Never the prompt, the reply or a key. `state` is `waiting` (admitted, no settled reply yet),
/// `allowed` (settled and booked), `declined` (refused by a rule before anything was sent) or `failed` (the provider failed;
/// nothing booked).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct GatewayRequestRow {
    pub id: String,
    pub org_id: String,
    pub workspace_id: String,
    pub user_id: String,
    pub at: i64,
    pub client_request_id: Option<String>,
    pub run_id: Option<String>,
    pub model: String,
    pub provider_kind: String,
    pub state: String,
    pub reason: Option<String>,
    pub scope: Option<String>,
    pub usage: UsageTotals,
    pub updated_at: i64,
}

/// Minimal correlation data for reviewing one held Gateway request, not a usage receipt.
pub struct GatewayUsageHoldReview {
    pub user_id: String,
    pub workspace_id: String,
    pub model: String,
    pub provider_kind: String,
    pub held_micros: i64,
    pub updated_at: i64,
    pub provider_reference: Option<String>,
}

/// Immutable operator attestation that one held request incurred no provider charge.
pub struct GatewayUsageHoldRelease {
    pub request_id: String,
    pub reviewed_updated_at: i64,
    pub released_micros: i64,
    pub provider_reference: String,
    pub evidence_reference: String,
    pub released_by: String,
    pub released_at: i64,
}

/// One previously booked estimate and its optional provider locator, not proof of actual cost.
pub struct GatewayEstimateReview {
    pub user_id: String,
    pub workspace_id: String,
    pub model: String,
    pub provider_kind: String,
    pub settled_at: i64,
    pub usage: UsageTotals,
    pub provider_reference: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GatewayEstimateAmounts {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cost_micros: i64,
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayEstimateCorrection {
    pub request_id: String,
    pub workspace_id: String,
    pub requester_id: String,
    pub provider_kind: String,
    pub provider_reference: String,
    pub evidence_reference: String,
    pub settled_at: i64,
    pub billing_month: String,
    pub billing_day: String,
    pub before: GatewayEstimateAmounts,
    pub after: GatewayEstimateAmounts,
    pub recorded_by: String,
    pub recorded_at: i64,
}

/// Receipt closing a review version without settling the provider hold.
pub struct GatewayUsageReviewClosure {
    pub request_id: String,
    pub reviewed_updated_at: i64,
    pub next_reviewed_updated_at: i64,
    pub held_micros: i64,
    pub provider_reference: String,
    pub closed_by: String,
    pub closed_at: i64,
}

/// Immutable operator attestation of a positive provider charge and exact token counts.
pub struct GatewayUsageHoldCharge {
    pub request_id: String,
    pub reviewed_updated_at: i64,
    pub held_micros: i64,
    pub provider_reference: String,
    pub provider_kind: String,
    pub evidence_reference: String,
    pub recorded_by: String,
    pub recorded_at: i64,
    pub usage: UsageTotals,
}

/// Which decided requests to list, newest first. `None` fields do not narrow.
#[derive(Debug, Clone, Default)]
pub struct GatewayRequestFilter {
    pub user_id: Option<String>,
    pub workspace_id: Option<String>,
    pub run_id: Option<String>,
    pub client_request_id: Option<String>,
    pub since_ms: i64,
    pub limit: i64,
}

/// All the decision counts and settled usage for one member of a reconciled run.
pub struct GatewayRunMemberTotals {
    pub user_id: String,
    pub usage: UsageTotals,
    pub waiting: i64,
    pub declined: i64,
    pub failed: i64,
    pub estimated: i64,
    pub released: i64,
}

/// A shared team bot blueprint an org (or one workspace) publishes for its members' agents.
#[derive(Debug, Clone)]
pub struct BotRow {
    pub id: String,
    pub org_id: String,
    pub workspace_id: Option<String>,
    pub name: String,
    pub role: String,
    pub instructions: String,
    pub default_mode: String,
    pub recommended_model: Option<String>,
    pub schedule_hint: Option<String>,
    pub allowed_actions: Vec<String>,
    /// One line, `""` when the bot has none.
    pub tagline: String,
    /// The look as JSON text (`{"seed", "hue"?, "glyph"?}`), `None` when the bot has none. Read it through
    /// `service::bots::stored_look`, which treats text that is not a look within the limits as no look.
    pub look_json: Option<String>,
    pub created_by: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Identifies one collaborative room: an app's named document inside a workspace or project
/// (docs/design/collaborative-sdk-and-accessibility.md § 4.2).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CollabRoomKey {
    pub org_id: String,
    /// `workspace` or `project`.
    pub scope_kind: String,
    pub scope_id: String,
    pub app_id: String,
    pub room: String,
}

/// One entry (`ns = "e"`) or arrangement value (`ns = "a"`) of a room. A tombstone keeps `seq`, `by_user` and `at`.
#[derive(Debug, Clone)]
pub struct CollabEntryRow {
    pub field_versions: Value,
    pub ns: String,
    pub key: String,
    /// `Null` for a tombstone.
    pub value: Value,
    pub seq: i64,
    pub by_user: String,
    pub at: i64,
    pub tomb: bool,
}

/// How people join an org and whether it has single sign-on: `{joinMode, allowedDomains, ssoProvider}`.
#[derive(Debug, Clone)]
pub struct OrgAccessRow {
    pub org_id: String,
    pub config: Value,
    pub updated_by: String,
    pub updated_at: i64,
}

// ---------------------------------------------------------------- addresses (docs/design/company-and-federation.md § Foundation)

/// The public host of another portal: a lowercase DNS name with an optional port (`mini.acme.com`, `portal.test:8443`).
/// Only the canonical spelling parses, so an address compares and stores as its string.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Host(String);

impl Host {
    pub fn parse(s: &str) -> Option<Host> {
        let (name, port) = match s.split_once(':') {
            Some((name, port)) => (name, Some(port)),
            None => (s, None),
        };
        let label = |l: &str| {
            (1..=63).contains(&l.len())
                && l.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
                && !l.starts_with('-')
                && !l.ends_with('-')
        };
        let port_ok = port.is_none_or(|p| {
            (1..=5).contains(&p.len()) && !p.starts_with('0') && p.bytes().all(|c| c.is_ascii_digit()) && p.parse::<u32>().is_ok_and(|n| n <= 65535)
        });
        ((1..=253).contains(&name.len()) && name.split('.').all(label) && port_ok).then(|| Host(s.to_string()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Display for Host {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// A person or a bot, on this portal or another: what a task is assigned to, who is in a conversation, who a notification
/// is for. Bots are not portal principals (docs/AGENTS.md), so a bot address names its owner and the portal only ever
/// authenticates the owner. An address on this portal never carries a host, so a portal that changes its public URL
/// keeps its own data as it is.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub enum Address {
    /// `user:<userId>`, or `user:<userId>@<host>` on another portal.
    User { id: String, host: Option<Host> },
    /// `bot:<ownerUserId>/<botId>`, or `bot:<ownerUserId>/<botId>@<host>` on another portal.
    Bot { owner: String, bot: String, host: Option<Host> },
    /// `system:<name>`: this portal itself, as the author of a notice it writes into a conversation ("not delivered").
    /// Nobody answers for it and nobody can name it: [`Address::parse`] (every request, delivery and member list) refuses
    /// it, and only rows this portal stored are read back with it ([`Address::parse_stored`]).
    System(String),
}

/// A user or bot id in an address: 1 to 128 of `A-Z a-z 0-9 _ . -`, so `@` only ever starts the host.
fn is_address_id(x: &str) -> bool {
    (1..=128).contains(&x.len()) && x.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-'))
}

impl Address {
    /// A person on this portal; `None` for an id that cannot be in an address.
    pub fn user(id: &str) -> Option<Address> {
        is_address_id(id).then(|| Address::User { id: id.to_string(), host: None })
    }

    /// A bot on this portal; `None` for ids that cannot be in an address.
    pub fn bot(owner: &str, bot: &str) -> Option<Address> {
        (is_address_id(owner) && is_address_id(bot)).then(|| Address::Bot { owner: owner.to_string(), bot: bot.to_string(), host: None })
    }

    /// The author of the notices federation writes.
    pub fn federation() -> Address {
        Address::System("federation".into())
    }

    /// An address as this portal stored it: [`Address::parse`], or a `system:` author.
    pub fn parse_stored(s: &str) -> Option<Address> {
        match s.strip_prefix("system:") {
            Some(name) => is_address_id(name).then(|| Address::System(name.to_string())),
            None => Address::parse(s),
        }
    }

    /// The one parser of the wire form. A `system:` address is never accepted here.
    pub fn parse(s: &str) -> Option<Address> {
        let id = is_address_id;
        let (local, host) = match s.split_once('@') {
            Some((local, host)) => (local, Some(Host::parse(host)?)),
            None => (s, None),
        };
        if let Some(user) = local.strip_prefix("user:") {
            return id(user).then(|| Address::User { id: user.to_string(), host });
        }
        let (owner, bot) = local.strip_prefix("bot:")?.split_once('/')?;
        (id(owner) && id(bot)).then(|| Address::Bot { owner: owner.to_string(), bot: bot.to_string(), host })
    }

    /// Who answers for this address: the user, or the bot's owner. On another portal that is `<userId>@<host>`, which is
    /// never a local user id, so "is this mine" checks against a local user cannot match a remote address.
    pub fn owner(&self) -> Cow<'_, str> {
        let (id, host) = match self {
            Address::User { id, host } | Address::Bot { owner: id, host, .. } => (id, host),
            // never a user id, which has no `:`
            Address::System(name) => return Cow::Owned(format!("system:{name}")),
        };
        match host {
            None => Cow::Borrowed(id),
            Some(h) => Cow::Owned(format!("{id}@{h}")),
        }
    }

    /// The other portal this address lives on; `None` on this portal.
    pub fn host(&self) -> Option<&Host> {
        match self {
            Address::User { host, .. } | Address::Bot { host, .. } => host.as_ref(),
            Address::System(_) => None,
        }
    }

    pub fn is_local(&self) -> bool {
        self.host().is_none()
    }

    pub fn is_bot(&self) -> bool {
        matches!(self, Address::Bot { .. })
    }

    pub fn is_system(&self) -> bool {
        matches!(self, Address::System(_))
    }

    /// Refuses an address on another portal: nothing reaches other portals until federation is turned on
    /// (`invalid_input`, `detail.code = "federation_disabled"`).
    pub fn require_local(&self) -> MiniResult<()> {
        if self.is_local() {
            return Ok(());
        }
        Err(MiniError::invalid(format!("{self} is on another portal, and this portal does not exchange work or messages with other portals yet."))
            .with_detail(serde_json::json!({"code": "federation_disabled", "address": self})))
    }
}

impl std::fmt::Display for Address {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let host = match self {
            Address::User { id, host } => {
                write!(f, "user:{id}")?;
                host
            }
            Address::Bot { owner, bot, host } => {
                write!(f, "bot:{owner}/{bot}")?;
                host
            }
            Address::System(name) => return write!(f, "system:{name}"),
        };
        match host {
            Some(h) => write!(f, "@{h}"),
            None => Ok(()),
        }
    }
}

impl TryFrom<String> for Address {
    type Error = String;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        Address::parse(&s).ok_or_else(|| format!("'{s}' is not an address (user:<id> or bot:<ownerId>/<botId>, with @<host> for another portal)"))
    }
}

impl From<Address> for String {
    fn from(a: Address) -> String {
        a.to_string()
    }
}

str_enum!(ConversationKind { Channel => "channel", Dm => "dm", Mail => "mail" });

/// Where a conversation lives. Who can see the scope bounds who can read the conversation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConversationScope {
    Org,
    Workspace(String),
    Project { workspace: String, project: String },
}

#[derive(Debug, Clone)]
pub struct ConversationRow {
    pub id: String,
    pub org_id: String,
    pub kind: ConversationKind,
    pub title: Option<String>,
    pub scope: ConversationScope,
    /// The sorted pair of a direct message, so the same two addresses always get the same one.
    pub dm_key: Option<String>,
    /// The creator's retry key.
    pub client_id: Option<String>,
    pub created_by: String,
    pub created_at: i64,
    /// Highest `seq` handed out.
    pub head: i64,
    pub last_at: i64,
    /// A channel anyone who may write in its scope joins by asking for it by title.
    pub open: bool,
}

#[derive(Debug, Clone)]
pub struct ConversationMember {
    pub address: Address,
    /// How far this address has read.
    pub read_seq: i64,
    /// It reads the messages after this one: the head when it was added to mail, else 0.
    pub from_seq: i64,
}

#[derive(Debug, Clone)]
pub struct MessageRow {
    pub id: String,
    pub conversation_id: String,
    pub seq: i64,
    pub from: Address,
    /// The person who sent it: the user in `from`, or the owner of the bot in `from`.
    pub sender_id: String,
    pub via: Option<String>,
    pub client_id: Option<String>,
    pub subject: Option<String>,
    pub body: String,
    pub mentions: Vec<Address>,
    pub reply_to: Option<String>,
    pub hops: i64,
    pub at: i64,
    /// When its author last corrected it.
    pub edited_at: Option<i64>,
    /// When its author took it back: `body` is then only the sentence that says so.
    pub removed_at: Option<i64>,
}

/// What an `org_notifications` row points at.
#[derive(Debug, Clone, Copy)]
pub enum NotificationAbout<'a> {
    /// A mention in a task comment.
    TaskComment { task: &'a str, comment: &'a str },
    /// A mention in a message.
    Message { conversation: &'a str, message: &'a str },
    /// The task was assigned to `assignee`: the recipient, or one of the recipient's bots. `via`: the agent, or the team's rule, that
    /// did it for the sender.
    TaskAssigned { task: &'a str, assignee: &'a Address, via: Option<&'a str> },
    /// The bot `assignee` the recipient gave the task to moved its work to `state` (done, failed, waiting for its owner).
    TaskWork { task: &'a str, assignee: &'a Address, state: WorkState },
    /// Someone asked for the high-risk task's approval, and the recipient is one who can decide it.
    ReviewRequested { task: &'a str },
    AssignedPlanChanges { task: &'a str, result: &'a str },
    AssignedPlanRevisionReady { task: &'a str, original: &'a str },
    AssignedPlanRevisionDecided { task: &'a str, original: &'a str },
    AssignedPlanSuccessorReady { task: &'a str, binding: &'a str },
    AssignedPlanSuccessorDecided { task: &'a str, binding: &'a str },
}

str_enum!(
    /// Whose work a registered bot starts on at once (docs/design/company-and-federation.md § 2): its owner only, people who share
    /// the task's workspace (team) with the owner, or anyone in the org. Anyone else's work waits for the owner to start it.
    AcceptsFrom { Owner => "owner", Team => "team", Org => "org" }
);

/// A bot its owner registered at the portal (`org_bot_members`): only a registered bot can be assigned a task.
#[derive(Debug, Clone, PartialEq)]
pub struct BotMember {
    pub org_id: String,
    /// `bot:<owner>/<botId>`, always local.
    pub address: Address,
    pub owner_user_id: String,
    pub name: String,
    pub role: String,
    pub accepts_from: AcceptsFrom,
    /// The workspace whose Agent holds the bot: its owner's devices run its work there.
    pub workspace_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    /// Whether work colleagues give it starts, waits for the owner, or is not taken at all: the owner's rule for colleagues,
    /// mirrored from the bot's rules on their device. The portal acts on `never` only (nobody else is offered the bot or may
    /// give it work); the owner's Agent decides the rest.
    pub colleagues: StartRule,
}

str_enum!(
    /// What a bot does with work from one source (docs/design/company-and-federation.md § 2): starts at once, waits for its
    /// owner's Start, or never takes it.
    StartRule { Start => "start", Ask => "ask", Never => "never" }
);

str_enum!(
    /// Where a bot's task is in its work: `queued → claimed → running → waiting_owner → done | failed` (`tasks::TRANSITIONS`).
    WorkState { Queued => "queued", Claimed => "claimed", Running => "running", WaitingOwner => "waiting_owner", Done => "done", Failed => "failed" }
);

str_enum!(
    /// What a task `waiting_owner` waits for: the owner to start work someone else gave the bot, to answer an approval the
    /// headless run could not ask, or to let a result go to people other than the owner.
    WorkWait { Start => "start", Approval => "approval", Result => "result" }
);

/// Someone whose words are in a task's title or notes (`tasks.content_by`). A bot's work is its owner's only when every
/// writer is the owner or one of the owner's bots (`tasks::work::trust`).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Writer {
    /// A person writing themselves, or one of their bots acting for them (`as`).
    By(Address),
    /// An agent or an app writing for a person (`via`): not that person's own words. The app's id when the person's host
    /// named the app that wrote it (`viaApp`, [`app_id`]); `None` for an agent, or any app nobody vouched for.
    Via(String, Option<String>),
}

impl Writer {
    pub fn parse(s: &str) -> Option<Self> {
        match s.strip_prefix("via:") {
            Some(rest) => {
                let (user, app) = match rest.split_once(':') {
                    Some((u, a)) => (u, app_id(a)),
                    None => (rest, None),
                };
                (!user.is_empty()).then(|| Writer::Via(user.to_string(), app))
            }
            None => Address::parse(s).map(Writer::By),
        }
    }
}

impl std::fmt::Display for Writer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Writer::By(a) => write!(f, "{a}"),
            Writer::Via(user, None) => write!(f, "via:{user}"),
            Writer::Via(user, Some(app)) => write!(f, "via:{user}:{app}"),
        }
    }
}

/// An app's id (`dev.mini.capital`): lowercase dotted words, at most 100 characters; anything else is no app id.
pub fn app_id(s: &str) -> Option<String> {
    let s = s.trim();
    let word = |w: &str| !w.is_empty() && w.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') && !w.starts_with('-');
    (s.len() <= 100 && s.split('.').count() >= 2 && s.split('.').all(word)).then(|| s.to_string())
}

str_enum!(
    /// Who shaped a bot's task, as one of the work sources its owner sets rules for (docs/design/company-and-federation.md
    /// § 2, "One trust policy"): `own` (the owner or the owner's bots), `teammate` (a person who wrote or edited a task the
    /// owner gave the bot), `colleague` (a person who gave it the task, while the org shares bots and the bot's
    /// `accepts_from` covers them), `app` (an agent or an app writing or assigning for someone), `federated` (anyone on
    /// another portal), `outside` (a person neither covers: their work always waits for the owner), `unknown`.
    PartySource { Own => "own", Teammate => "teammate", Colleague => "colleague", App => "app", Federated => "federated", Outside => "outside", Unknown => "unknown" }
);

impl PartialOrd for PartySource {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

/// In the order of [`PartySource::ALL`], so a task's parties list the same way every time.
impl Ord for PartySource {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        let at = |s: &PartySource| PartySource::ALL.iter().position(|x| x == s);
        at(self).cmp(&at(other))
    }
}

str_enum!(
    /// How far a bot's work goes without its owner: `owner` (it starts, and its report goes out), `trusted` (it starts, its
    /// report waits for the owner), `other` (it waits for the owner to start it, and its report too).
    Trust { Owner => "owner", Trusted => "trusted", Other => "other" }
);

impl Trust {
    /// The less trusted of the two.
    pub fn and(self, other: Trust) -> Trust {
        let rank = |t: Trust| match t {
            Trust::Owner => 0,
            Trust::Trusted => 1,
            Trust::Other => 2,
        };
        if rank(other) > rank(self) { other } else { self }
    }
}

str_enum!(
    /// Why a bot's work failed, as everyone who can read the board sees it: a code with a fixed message. What went wrong in
    /// detail (an exception, a model's error) stays on the owner's device.
    WorkError {
        BotMissing => "bot_missing", CircuitOpen => "circuit_open", NotStarted => "not_started", RunFailed => "run_failed",
        RunStopped => "run_stopped", Declined => "declined", HostGaveUp => "host_gave_up", NotAccepted => "not_accepted",
        ReportExpired => "report_expired"
    }
);

impl WorkError {
    pub fn message(self) -> &'static str {
        match self {
            WorkError::BotMissing => "The bot is not on the device that took the task.",
            WorkError::CircuitOpen => "The bot stopped running by itself after repeated failures; its owner can reset it.",
            WorkError::NotStarted => "The run could not start.",
            WorkError::RunFailed => "The run failed.",
            WorkError::RunStopped => "The run stopped early.",
            WorkError::Declined => "Its owner turned it down.",
            WorkError::HostGaveUp => "The device that took it could not finish it.",
            WorkError::NotAccepted => "The bot's owner does not let it take work like this.",
            WorkError::ReportExpired => "Its report waited a week for the bot's owner and was dropped.",
        }
    }
}

impl WorkWait {
    /// What a task waiting for its owner says, to everyone who can read the board.
    pub fn message(self) -> &'static str {
        match self {
            WorkWait::Start => "It waits for the bot's owner to start it.",
            WorkWait::Approval => "It stopped for an approval only the bot's owner can give.",
            WorkWait::Result => "Its report waits for the bot's owner to let it go.",
        }
    }
}

/// A report waiting for its owner's yes (`waiting_owner`, `result`): the run that wrote it and a hash of its text. The text stays
/// on the device that ran it; only that report, from a device that holds it, can be let go, and turning it down ends it on
/// every device.
#[derive(Debug, Clone, PartialEq)]
pub struct HeldReport {
    pub run: String,
    pub hash: String,
}

/// What else must hold for a work compare-and-set: nothing, the claim is this host's, the claim is older than a time, the
/// report waiting is this one, or queued work is not deferred past a time.
#[derive(Debug, Clone, Copy)]
pub enum WorkFence<'a> {
    Any,
    Host(&'a str),
    StaleBefore(i64),
    Held(&'a HeldReport),
    ReadyAt(i64),
}

/// A bot task's work, as the portal keeps it: the state, which host holds it and since when.
#[derive(Debug, Clone, PartialEq)]
pub struct TaskWork {
    pub state: WorkState,
    /// Set exactly when `state` is `waiting_owner`.
    pub wait: Option<WorkWait>,
    pub host: Option<String>,
    pub claimed_at: Option<i64>,
    /// Set only when `state` is `failed`.
    pub error: Option<WorkError>,
    /// Set exactly when it waits for the owner's yes on a report.
    pub held: Option<HeldReport>,
    /// Queued work that may not be claimed before this time (the bot is over its runs per hour).
    pub deferred_until: Option<i64>,
}

/// Whether new dispatch is paused for one work order (a root task and the subtasks split from it): one row per order, moved only
/// by compare-and-set on `revision` (Prompt 56, `service::run_control`). No row means never paused (revision 0).
#[derive(Debug, Clone, PartialEq)]
pub struct DispatchPause {
    /// The work order's root task.
    pub task_id: String,
    pub org_id: String,
    pub paused: bool,
    pub revision: i64,
    pub reason: String,
    /// Who paused, who resumed, and when each happened (the last of each).
    pub paused_by: Option<String>,
    pub paused_at: Option<i64>,
    pub resumed_by: Option<String>,
    pub resumed_at: Option<i64>,
}

#[cfg(test)]
mod address_tests {
    use super::*;
    use serde_json::json;

    const VECTORS: &str = include_str!("../../../sdk/js/contract/address.cases.json");

    #[test]
    fn the_shared_vectors_parse_the_same_here_as_in_the_sdk() {
        let v: Value = serde_json::from_str(VECTORS).unwrap();
        for c in v["valid"].as_array().unwrap() {
            let s = c["address"].as_str().unwrap();
            let a = Address::parse(s).unwrap_or_else(|| panic!("{s} should parse"));
            assert_eq!(a.to_string(), s, "round trip");
            assert_eq!(a.owner(), c["owner"].as_str().unwrap(), "{s}");
            assert_eq!(a.host().map(Host::as_str), c["host"].as_str(), "{s}");
            assert_eq!(a.is_local(), c["host"].is_null(), "{s}");
            match (&a, c["kind"].as_str().unwrap()) {
                (Address::User { .. }, "user") => {}
                (Address::Bot { bot, .. }, "bot") => assert_eq!(bot, c["bot"].as_str().unwrap()),
                _ => panic!("{s} has the wrong kind"),
            }
            assert_eq!(serde_json::from_value::<Address>(json!(s)).unwrap(), a);
            assert_eq!(serde_json::to_value(&a).unwrap(), json!(s));
        }
        for bad in v["invalid"].as_array().unwrap() {
            let s = bad.as_str().unwrap();
            assert_eq!(Address::parse(s), None, "{s:?} should not parse");
            assert!(serde_json::from_value::<Address>(json!(s)).is_err());
        }
    }

    /// The portal's own author of notices is read back from stored rows only: no request, delivery or member list can
    /// name it, and it answers for no user.
    #[test]
    fn a_system_address_is_only_read_back_from_storage() {
        let a = Address::parse_stored("system:federation").unwrap();
        assert_eq!((a.clone(), a.to_string()), (Address::federation(), "system:federation".to_string()));
        assert!(a.is_system() && !a.is_bot() && a.owner().contains(':'));
        assert_eq!(Address::parse("system:federation"), None);
        assert!(serde_json::from_value::<Address>(json!("system:federation")).is_err());
        assert_eq!(serde_json::to_value(&a).unwrap(), json!("system:federation"));
        assert_eq!(Address::parse_stored("system:"), None);
        assert_eq!(Address::parse_stored("user:u1"), Address::user("u1"));
    }

    /// A small deterministic generator, so the properties below cover many shapes without a dependency.
    struct Gen(u64);
    impl Gen {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn pick(&mut self, alphabet: &[u8], min: usize, max: usize) -> String {
            let n = min + (self.next() as usize) % (max - min + 1);
            (0..n).map(|_| alphabet[(self.next() as usize) % alphabet.len()] as char).collect()
        }
        fn id(&mut self) -> String {
            self.pick(b"ABCxyz019_.-", 1, 20)
        }
        fn host(&mut self) -> Option<Host> {
            if self.next().is_multiple_of(3) {
                return None;
            }
            let labels: Vec<String> = (0..1 + self.next() % 3)
                .map(|_| format!("a{}0", self.pick(b"abc-9", 0, 5)))
                .collect();
            let port = if self.next().is_multiple_of(2) {
                format!(":{}", 1 + self.next() % 65535)
            } else {
                String::new()
            };
            Some(
                Host::parse(&format!("{}{port}", labels.join(".")))
                    .expect("generated hosts are valid"),
            )
        }
        fn address(&mut self) -> Address {
            let host = self.host();
            if self.next().is_multiple_of(2) {
                Address::User {
                    id: self.id(),
                    host,
                }
            } else {
                Address::Bot { owner: self.id(), bot: self.id(), host }
            }
        }
    }

    #[test]
    fn every_address_round_trips_through_its_wire_form() {
        let mut g = Gen(0x9e37_79b9_7f4a_7c15);
        for _ in 0..5_000 {
            let a = g.address();
            let s = a.to_string();
            assert_eq!(Address::parse(&s), Some(a.clone()), "{s}");
            assert_eq!(a.is_local(), !s.contains('@'));
        }
    }

    #[test]
    fn a_remote_bot_is_never_local_and_never_owned_by_a_local_user() {
        let mut g = Gen(0x2545_f491_4f6c_dd1d);
        for _ in 0..5_000 {
            let me = g.id();
            let Some(host) = g.host() else { continue };
            let a = Address::parse(&format!("bot:{me}/{}@{host}", g.id())).unwrap();
            assert!(!a.is_local());
            assert_ne!(a.owner(), me.as_str());
            assert_eq!(a.owner(), format!("{me}@{host}"));
            assert!(a.require_local().is_err());
        }
        let local = Address::bot("usr_me", "x").unwrap();
        assert!(local.is_local() && local.owner() == "usr_me" && local.require_local().is_ok());
    }

    #[test]
    fn the_constructors_refuse_what_parse_refuses() {
        // an id with an `@` would print as an address on another portal
        assert_eq!(Address::bot("usr_me", "x@other.test"), None);
        assert_eq!(Address::user("u@other.test"), None);
        assert_eq!(Address::user(""), None);
        assert_eq!(Address::bot("a/b", "c"), None);
        assert_eq!(Address::user(&"x".repeat(129)), None);
        let mut g = Gen(0x1234_5678_9abc_def1);
        for _ in 0..2_000 {
            let (owner, bot) = (g.id(), g.id());
            let a = Address::bot(&owner, &bot).unwrap();
            assert_eq!(Address::parse(&a.to_string()), Some(a));
            assert_eq!(Address::user(&owner).map(|a| a.to_string()), Some(format!("user:{owner}")));
        }
    }

    #[test]
    fn a_remote_address_is_refused_as_federation_disabled() {
        let e = Address::parse("user:u@other.test").unwrap().require_local().unwrap_err();
        assert_eq!(e.code, mini_contract::ErrorCode::InvalidInput);
        assert_eq!(e.detail.unwrap()["code"], "federation_disabled");
    }

    #[test]
    fn local_addresses_sort_as_they_always_have() {
        // A direct message's key is its two members in this order, so it must not move for stored conversations.
        let mut v = [
            Address::bot("a", "b").unwrap(),
            Address::user("b").unwrap(),
            Address::user("a").unwrap(),
        ];
        v.sort();
        assert_eq!(v.iter().map(Address::to_string).collect::<Vec<_>>(), ["user:a", "user:b", "bot:a/b"]);
    }
}
