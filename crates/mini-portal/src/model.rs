//! Portal records and enums. JSON is camelCase (docs/PORTAL_API.md).

use mini_contract::{MiniError, MiniResult, ScopeKind};
use serde::{Deserialize, Serialize};
use serde_json::Value;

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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub org_id: String,
    pub slug: String,
    pub name: String,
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
pub struct OidcStateRow {
    pub state: String,
    pub org_id: String,
    pub code_verifier: String,
    pub nonce: String,
    pub redirect_uri: String,
    pub expires_at: i64,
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

// ---------------------------------------------------------------- messages (docs/design/collaboration-framework.md)

/// Who sends or receives a message: a person, or a bot acting for the person who owns it. Bots are not portal
/// principals (docs/AGENTS.md), so a bot address names its owner and the portal only ever authenticates the owner.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub enum Address {
    /// `user:<userId>`
    User(String),
    /// `bot:<ownerUserId>/<botId>`
    Bot { owner: String, bot: String },
}

impl Address {
    /// The one parser of the wire form. Ids are 1 to 128 of `A-Z a-z 0-9 _ . -`.
    pub fn parse(s: &str) -> Option<Address> {
        let id = |x: &str| (1..=128).contains(&x.len()) && x.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-'));
        if let Some(user) = s.strip_prefix("user:") {
            return id(user).then(|| Address::User(user.to_string()));
        }
        let (owner, bot) = s.strip_prefix("bot:")?.split_once('/')?;
        (id(owner) && id(bot)).then(|| Address::Bot { owner: owner.to_string(), bot: bot.to_string() })
    }

    /// The person who answers for this address: the user, or the bot's owner.
    pub fn owner(&self) -> &str {
        match self {
            Address::User(id) | Address::Bot { owner: id, .. } => id,
        }
    }
}

impl std::fmt::Display for Address {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Address::User(id) => write!(f, "user:{id}"),
            Address::Bot { owner, bot } => write!(f, "bot:{owner}/{bot}"),
        }
    }
}

impl TryFrom<String> for Address {
    type Error = String;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        Address::parse(&s).ok_or_else(|| format!("'{s}' is not an address (user:<id> or bot:<ownerId>/<botId>)"))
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
}

/// What an `org_notifications` row points at.
#[derive(Debug, Clone, Copy)]
pub enum NotificationAbout<'a> {
    TaskComment { task: &'a str, comment: &'a str },
    Message { conversation: &'a str, message: &'a str },
}
