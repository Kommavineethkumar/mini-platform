//! Team board: shared tasks per workspace (optionally per project), assigned to an [`Address`]: a person or a bot.
//!
//! Every function takes a [`Tx`] and the calling user; the HTTP handlers and the demo seed both go
//! through here. Permissions (docs/PORTAL_API.md § Team board):
//!
//! * read: anyone who can see the workspace or project, guests included (`Perm::ReadTasks`);
//! * create, edit, move, comment: org members who are not guests (`Perm::WriteTasks`);
//! * delete: the task's creator, or a workspace admin (org owners and admins count as such).
//!
//! Boards are created on first write. A board nobody has written to yet is returned with the
//! default columns and no tasks. Every change writes an audit row (`task.*`, `board.columns`).

#[path = "task_discussion.rs"]
pub mod discussion;
#[path = "task_work.rs"]
pub mod work;
#[path = "task_run_control.rs"]
pub mod run_control;

use crate::appconfig::{self, Level, ScopeIds};
use crate::boardcfg::{self, BoardConfig, FieldDef, FieldFilter, FieldKind};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::service::{conflict, double_option, people};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

pub const MAX_COLUMNS: usize = 8;
pub const MAX_LABELS: usize = 8;
pub const MAX_TITLE: usize = 200;
pub const MAX_NOTES: usize = 10_000;
pub const MAX_COMMENT: usize = 4_000;
pub const MAX_TASKS_PER_BOARD: usize = 2_000;
pub const MAX_DEPENDENCIES_PER_TASK: usize = 25;

// ---------------------------------------------------------------- rows

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Column {
    pub id: String,
    pub name: String,
}

pub fn default_columns() -> Vec<Column> {
    [
        ("todo", "To do"),
        ("doing", "Doing"),
        ("review", "Review"),
        ("done", "Done"),
    ]
    .into_iter()
    .map(|(id, name)| Column {
        id: id.into(),
        name: name.into(),
    })
    .collect()
}

#[derive(Debug, Clone)]
pub struct Board {
    pub id: String,
    /// The workspace id, or the project id for a project board (unique per board).
    pub key: String,
    pub org_id: String,
    pub workspace_id: String,
    pub project_id: Option<String>,
    pub columns: Vec<Column>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct TaskRow {
    pub id: String,
    pub board_id: String,
    pub org_id: String,
    pub workspace_id: String,
    pub project_id: Option<String>,
    pub title: String,
    pub notes: String,
    pub column_id: String,
    pub position: i64,
    /// A person or a bot on this portal.
    pub assignee: Option<Address>,
    /// What to call a bot assignee; with no `assignee`, the free-text agent name tasks had before addresses (until bots are
    /// registered, docs/design/company-and-federation.md § 2).
    pub assignee_label: Option<String>,
    /// `YYYY-MM-DD`.
    pub due: Option<String>,
    pub milestone_id: Option<String>,
    pub labels: Vec<String>,
    pub created_by: String,
    /// Set when an agent created the task on a person's behalf.
    pub via: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub updated_by: String,
    /// Custom field values by field id (typed, see [`crate::boardcfg`]). Values of hidden, removed or retyped
    /// fields stay here; clients only see what fits the board's current fields.
    pub fields: Map<String, Value>,
    pub risk: Risk,
    pub approval_status: String,
    pub approved_by: Option<String>,
    pub approved_at: Option<i64>,
    /// A bot assignee's work (`None` for anyone else, and for tasks adopted from a free-text agent until they are reassigned).
    pub work: Option<TaskWork>,
    /// Who gave the task its assignee: a person, or a lead bot acting for its owner.
    pub assigned_by: Option<Address>,
    /// The assignment was made by an agent or an app writing for `assigned_by` (`via`): not that person's own choice.
    pub assigned_via: bool,
    /// The app that made it, when the person's host named it (`viaApp`).
    pub assigned_app: Option<String>,
    /// The task a lead bot split this one from.
    pub parent_id: Option<String>,
    /// Everyone whose words are in the title and notes: each person, bot or agent that wrote them, kept when anything else
    /// changes (assigning, moving, labels, approvals, the bot's own moves). Whose work a bot's task is follows from it.
    pub content_by: BTreeSet<Writer>,
}

#[derive(Debug, Clone)]
pub struct TaskComment {
    pub id: String,
    pub task_id: String,
    pub author_id: String,
    pub via: Option<String>,
    pub body: String,
    pub created_at: i64,
    /// Written as one of the author's bots (`bot:<author>/<botId>`); `None` for the author themselves.
    pub from: Option<Address>,
}

// ---------------------------------------------------------------- input

/// Where a board lives.
#[derive(Debug, Clone)]
pub enum ScopeRef {
    Workspace(String),
    Project(String),
}

/// What `assignee` may be in a request: an address, or for one release the objects that came before addresses,
/// `{"kind": "user", "id"}` (read as `user:<id>`) and `{"kind": "agent", "name"}` (a free-text agent: no address, a label).
#[derive(Debug, Clone, PartialEq)]
pub enum AssigneeIn {
    Address(Address),
    Legacy(String),
}

impl<'de> Deserialize<'de> for AssigneeIn {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        use serde::de::Error;
        let shape = "assignee is an address (user:<id> or bot:<ownerId>/<botId>) or null";
        match Value::deserialize(d)? {
            Value::String(s) => Address::parse(&s).map(AssigneeIn::Address).ok_or_else(|| D::Error::custom(format!("'{s}' is not an address: {shape}."))),
            Value::Object(o) => match (o.get("kind").and_then(Value::as_str), o.get("id").and_then(Value::as_str), o.get("name").and_then(Value::as_str)) {
                (Some("user"), Some(id), _) => Address::parse(&format!("user:{id}"))
                    .filter(Address::is_local)
                    .map(AssigneeIn::Address)
                    .ok_or_else(|| D::Error::custom(format!("'{id}' is not a user id."))),
                (Some("agent"), _, Some(name)) => Ok(AssigneeIn::Legacy(name.to_string())),
                _ => Err(D::Error::custom(format!("{shape}."))),
            },
            _ => Err(D::Error::custom(format!("{shape}."))),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TaskIn {
    pub title: String,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub column: Option<String>,
    #[serde(default)]
    pub assignee: Option<AssigneeIn>,
    /// Ignored: a bot is called by its registered name. Read for one release.
    #[serde(default)]
    pub assignee_label: Option<String>,
    #[serde(default)]
    pub due: Option<String>,
    #[serde(default)]
    pub milestone_id: Option<String>,
    #[serde(default)]
    pub labels: Option<Vec<String>>,
    /// Name of the agent acting for the caller (shown on the task and in the audit).
    #[serde(default)]
    pub via: Option<String>,
    /// With `via`: the id of the app writing, as the caller's host knows it (`dev.mini.capital`), so a bot's owner can let
    /// that app's work start on its own. Never an agent's own name for itself.
    #[serde(default)]
    pub via_app: Option<String>,
    /// Custom field values keyed by field id or name.
    #[serde(default)]
    pub fields: Option<Map<String, Value>>,
    #[serde(default)]
    pub risk: Option<String>,
    /// The task this one is split from (a lead bot's subtask).
    #[serde(default)]
    pub parent_id: Option<String>,
    /// One of the caller's bots, when a lead bot creates the task for its owner (`bot:<caller>/<botId>`).
    #[serde(default, rename = "as")]
    pub acting_as: Option<Address>,
}

/// `null` clears `assignee` and `due`; an absent key leaves them alone.
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TaskPatch {
    #[serde(default)]
    pub base: Option<Value>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub column: Option<String>,
    /// Position inside the target column (default: the end).
    #[serde(default)]
    pub index: Option<usize>,
    #[serde(default, deserialize_with = "double_option")]
    pub assignee: Option<Option<AssigneeIn>>,
    /// Ignored, as on create.
    #[serde(default)]
    pub assignee_label: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    pub due: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub milestone_id: Option<Option<String>>,
    #[serde(default)]
    pub labels: Option<Vec<String>>,
    /// Custom field values keyed by field id or name; `null` clears a value, an absent key is left alone.
    #[serde(default)]
    pub fields: Option<Map<String, Value>>,
    #[serde(default)]
    pub force: bool,
    #[serde(default)]
    pub risk: Option<String>,
    /// Name of the agent or app writing for the caller: the title and notes it writes are not the caller's own words.
    #[serde(default)]
    pub via: Option<String>,
    /// With `via`: the app's id, as on create.
    #[serde(default)]
    pub via_app: Option<String>,
}

/// Who a request's title and notes are from: the bot the caller acts as, an agent or app writing for them (with the app's id
/// when their host named it), or the caller.
fn writer(user: &User, acting_as: Option<&Address>, via: Option<&str>, via_app: Option<&str>) -> Writer {
    match (acting_as, via) {
        (Some(bot), _) => Writer::By(bot.clone()),
        (None, Some(_)) => Writer::Via(user.id.clone(), via_app.map(String::from)),
        // an id that is no address cannot be anyone's own words
        (None, None) => Address::user(&user.id).map(Writer::By).unwrap_or_else(|| Writer::Via(user.id.clone(), None)),
    }
}

/// `viaApp` of a request: an app id, and only with `via` (an app is always also named for the people who read the task).
fn clean_via_app(via: Option<&str>, app: Option<&str>) -> MiniResult<Option<String>> {
    match app.map(str::trim).filter(|a| !a.is_empty()) {
        None => Ok(None),
        Some(_) if via.is_none() => Err(MiniError::invalid("viaApp goes with via: name the app for the people who read the task.")),
        Some(a) => app_id(a).map(Some).ok_or_else(|| MiniError::invalid("viaApp is an app's id, such as dev.mini.capital.")),
    }
}

impl TaskPatch {
    /// The person this patch hands the task to, when that is all it does.
    fn only_reassigns_to(&self) -> Option<&str> {
        // Every field is named, so one added later does not ride along with a manager's reassignment unnoticed.
        // `via` only says an agent or app made the change for the caller; the assignment is still the manager's.
        let TaskPatch { base: _, title, notes, column, index, assignee, assignee_label: _, due, milestone_id, labels, fields, force, risk, via: _, via_app: _ } = self;
        let untouched = title.is_none()
            && notes.is_none()
            && column.is_none()
            && index.is_none()
            && due.is_none()
            && milestone_id.is_none()
            && labels.is_none()
            && fields.as_ref().is_none_or(Map::is_empty)
            && risk.is_none()
            && !force;
        match assignee {
            Some(Some(AssigneeIn::Address(Address::User { id, host: None }))) if untouched => Some(id),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalIn {
    pub note: Option<String>,
    pub decision: Option<String>,
    /// An agent or app asking for the caller (the caller's host stamps it). It may ask for approval, never decide one.
    #[serde(default)]
    pub via: Option<String>,
    /// The `updatedAt` the reviewer was looking at; when the task has changed since, the decision is refused (409) so a
    /// phone that was offline never decides on a request it has not seen.
    #[serde(default)]
    pub expected_updated_at: Option<i64>,
}

fn approval_response(tx: &mut dyn Tx, user: &User, t: &TaskRow) -> MiniResult<Value> {
    let sc = Scope::of_task(t);
    let cfg = boardcfg::load_board_config(tx, &sc.org_id, &sc.workspace_id, sc.project_id.as_deref())?;
    let count = tx.task_comments(&t.id)?.len() as i64;
    let mut names = Names::default();
    Ok(json!({"task": task_json(tx, user, &mut names, t, count, &cfg.fields)?}))
}

pub fn request_approval(tx: &mut dyn Tx, user: &User, id: &str, input: ApprovalIn) -> MiniResult<Value> {
    let mut t = find_task(tx, id)?;
    let sc = Scope::of_task(&t);
    require(tx, user, Perm::WriteTasks, &sc)?;
    if t.risk != Risk::High {
        return Err(MiniError::invalid("Approval can only be requested for a high-risk task."));
    }
    let note = input.note.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| clean_short(s, 1000, "Approval note")).transpose()?.unwrap_or_default();
    t.approval_status = "pending".into();
    t.approved_by = None;
    t.approved_at = None;
    t.updated_at = now_ms();
    t.updated_by = user.id.clone();
    tx.update_task(&t)?;
    audit(tx, &t.org_id, user, None, "task.approval.request", "task", &t.id, json!({"workspaceId":t.workspace_id,"projectId":t.project_id,"note": note}))?;
    // Everyone who could decide it (but the asker) gets one inbox row for the task; asking again makes it unread and newest.
    for (m, _) in tx.org_members(&t.org_id)? {
        if m.user_id != user.id && can_decide_approval(tx, &m, &t)? {
            tx.notification_put(&t.org_id, NotificationAbout::ReviewRequested { task: &t.id }, &m.user_id, &user.id, &t.title)?;
        }
    }
    approval_response(tx, user, &t)
}

/// Whether the org member may approve or reject the task's high-risk approval: an active org owner, admin or approver, or a
/// non-guest who is the task's workspace admin or project manager.
fn can_decide_approval(tx: &mut dyn Tx, m: &OrgMember, t: &TaskRow) -> MiniResult<bool> {
    if m.status != MemberStatus::Active {
        return Ok(false);
    }
    if matches!(m.role, OrgRole::Owner | OrgRole::Admin | OrgRole::Approver) {
        return Ok(true);
    }
    if m.role == OrgRole::Guest {
        return Ok(false);
    }
    Ok(tx.scope_member_role(MemberScope::Workspace, &t.workspace_id, &m.user_id)?.as_deref() == Some(WsRole::Admin.as_str())
        || t.project_id.as_deref().map(|p| tx.scope_member_role(MemberScope::Project, p, &m.user_id)).transpose()?.flatten().as_deref()
            == Some(ProjectRole::Manager.as_str()))
}

/// Whether `user` may decide the task's high-risk approval now.
pub(crate) fn can_decide(tx: &mut dyn Tx, user: &User, t: &TaskRow) -> MiniResult<bool> {
    match tx.org_member(&t.org_id, &user.id)? {
        Some(m) => can_decide_approval(tx, &m, t),
        None => Ok(false),
    }
}

pub fn decide_approval(tx: &mut dyn Tx, user: &User, id: &str, input: ApprovalIn) -> MiniResult<Value> {
    let mut t = find_task(tx, id)?;
    if clean_via(input.via.as_deref())?.is_some() {
        return Err(MiniError::forbidden("A person decides an approval; an agent or app writing for them cannot."));
    }
    if !can_decide(tx, user, &t)? {
        return Err(MiniError::forbidden("Only an organization owner, admin or approver, workspace admin, or project manager can decide task approval."));
    }
    if t.risk != Risk::High || t.approval_status != "pending" {
        return Err(MiniError::invalid("This task has no pending high-risk approval."));
    }
    if let Some(seen) = input.expected_updated_at {
        if seen != t.updated_at {
            return Err(MiniError::new(ErrorCode::Conflict, "This request changed after you opened it. Reload it and read the latest version before deciding."));
        }
    }
    let decision = input.decision.as_deref().unwrap_or("approved");
    let status = match decision {
        "approve" | "approved" => "approved",
        "reject" | "rejected" => "rejected",
        _ => return Err(MiniError::invalid("decision must be approve or reject.")),
    };
    let note = input.note.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| clean_short(s, 1000, "Approval note")).transpose()?.unwrap_or_default();
    let at = now_ms();
    t.approval_status = status.into();
    t.approved_by = Some(user.id.clone());
    t.approved_at = Some(at);
    t.updated_at = at;
    t.updated_by = user.id.clone();
    tx.update_task(&t)?;
    audit(tx, &t.org_id, user, None, "task.approval.decide", "task", &t.id, json!({"workspaceId":t.workspace_id,"projectId":t.project_id,"decision": status, "note": note}))?;
    approval_response(tx, user, &t)
}

pub fn reject_approval(tx: &mut dyn Tx, user: &User, id: &str, mut input: ApprovalIn) -> MiniResult<Value> {
    input.decision = Some("rejected".into());
    decide_approval(tx, user, id, input)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveIn {
    pub column: String,
    #[serde(default)]
    pub index: Option<usize>,
    #[serde(default)]
    pub force: bool,
    /// An agent or app moving the card for the caller, as on a patch (the caller's host stamps it).
    #[serde(default)]
    pub via: Option<String>,
    #[serde(default)]
    pub via_app: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CommentIn {
    pub body: String,
    #[serde(default)]
    pub via: Option<String>,
    /// One of the caller's bots, when a bot reports back (`bot:<caller>/<botId>`); absent: the caller.
    #[serde(default)]
    pub from: Option<Address>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyIn {
    pub depends_on_task_id: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ColumnIn {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ColumnsIn {
    pub columns: Vec<ColumnIn>,
}

/// Query string of the list endpoints.
#[derive(Debug, Clone, Deserialize, Default)]
pub struct TaskFilter {
    /// `me`, `mybots`, `bots`, `unassigned` or an address; `agents` (= `bots`) and `agent:<name>` (a free-text agent) for one
    /// release.
    pub assignee: Option<String>,
    pub column: Option<String>,
    pub label: Option<String>,
    pub q: Option<String>,
    /// `<field id or name>:<value>`: tasks whose custom field has that value (empty value: no value).
    pub field: Option<String>,
    /// A milestone id, or `none` for tasks without a milestone.
    pub milestone: Option<String>,
}

#[derive(Debug, PartialEq)]
enum AssigneeFilter {
    /// `user:<me>`.
    Me,
    /// No address and no free-text agent.
    Unassigned,
    /// Any bot, and the free-text agents tasks had before addresses.
    Bots,
    /// Bots the caller owns.
    MyBots,
    Address(Address),
    /// A free-text agent by name (`agent:<name>`).
    Label(String),
}

impl AssigneeFilter {
    fn matches(&self, t: &TaskRow, me: &str) -> bool {
        match self {
            AssigneeFilter::Me => t.assignee.as_ref().is_some_and(|a| !a.is_bot() && a.owner() == me),
            AssigneeFilter::Unassigned => t.assignee.is_none() && t.assignee_label.is_none(),
            AssigneeFilter::Bots => t.assignee.as_ref().map_or(t.assignee_label.is_some(), Address::is_bot),
            AssigneeFilter::MyBots => t.assignee.as_ref().is_some_and(|a| a.is_bot() && a.owner() == me),
            AssigneeFilter::Address(a) => t.assignee.as_ref() == Some(a),
            AssigneeFilter::Label(n) => t.assignee.is_none() && t.assignee_label.as_deref() == Some(n),
        }
    }
}

impl TaskFilter {
    fn assignee(&self) -> MiniResult<Option<AssigneeFilter>> {
        let Some(a) = self
            .assignee
            .as_deref()
            .map(str::trim)
            .filter(|a| !a.is_empty())
        else {
            return Ok(None);
        };
        Ok(Some(match a {
            "me" => AssigneeFilter::Me,
            "unassigned" => AssigneeFilter::Unassigned,
            "bots" | "agents" => AssigneeFilter::Bots,
            "mybots" => AssigneeFilter::MyBots,
            _ => match (a.strip_prefix("agent:").map(str::trim), Address::parse(a)) {
                (Some(name), _) if !name.is_empty() => AssigneeFilter::Label(name.into()),
                (_, Some(address)) => AssigneeFilter::Address(address),
                _ => {
                    return Err(MiniError::invalid(
                        "assignee must be me, mybots, bots, unassigned or an address (user:<id>, bot:<ownerId>/<botId>).",
                    ))
                }
            },
        }))
    }

    fn matches(&self, t: &TaskRow, me: &str, assignee: &Option<AssigneeFilter>) -> bool {
        let ok_assignee = assignee.as_ref().is_none_or(|f| f.matches(t, me));
        let ok_col = self
            .column
            .as_deref()
            .filter(|c| !c.is_empty())
            .map(|c| t.column_id == c)
            .unwrap_or(true);
        let ok_label = self
            .label
            .as_deref()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(|l| t.labels.iter().any(|x| x.eq_ignore_ascii_case(l)))
            .unwrap_or(true);
        let ok_q = self
            .q
            .as_deref()
            .map(|q| q.trim().to_lowercase())
            .filter(|q| !q.is_empty())
            .map(|q| {
                q.split_whitespace().all(|w| {
                    t.title.to_lowercase().contains(w) || t.notes.to_lowercase().contains(w)
                })
            })
            .unwrap_or(true);
        let ok_milestone = self
            .milestone
            .as_deref()
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .map(|m| {
                if m == "none" {
                    t.milestone_id.is_none()
                } else {
                    t.milestone_id.as_deref() == Some(m)
                }
            })
            .unwrap_or(true);
        ok_assignee && ok_col && ok_label && ok_q && ok_milestone
    }
}

// ---------------------------------------------------------------- scope and permissions

struct Scope {
    org_id: String,
    workspace_id: String,
    project_id: Option<String>,
    key: String,
}

impl Scope {
    fn target(&self) -> Target {
        match &self.project_id {
            Some(p) => Target::Project(p.clone()),
            None => Target::Workspace(self.workspace_id.clone()),
        }
    }
    fn of_task(t: &TaskRow) -> Scope {
        Scope {
            org_id: t.org_id.clone(),
            workspace_id: t.workspace_id.clone(),
            project_id: t.project_id.clone(),
            key: t
                .project_id
                .clone()
                .unwrap_or_else(|| t.workspace_id.clone()),
        }
    }
}

fn resolve(tx: &mut dyn Tx, s: &ScopeRef) -> MiniResult<Scope> {
    match s {
        ScopeRef::Workspace(id) => {
            let w = tx
                .workspace_by_id(id)?
                .ok_or_else(|| MiniError::not_found("Workspace not found."))?;
            Ok(Scope {
                org_id: w.org_id,
                key: w.id.clone(),
                workspace_id: w.id,
                project_id: None,
            })
        }
        ScopeRef::Project(id) => {
            let p = tx
                .project_by_id(id)?
                .ok_or_else(|| MiniError::not_found("Project not found."))?;
            Ok(Scope {
                org_id: p.org_id,
                workspace_id: p.workspace_id,
                key: p.id.clone(),
                project_id: Some(p.id),
            })
        }
    }
}

fn require(tx: &mut dyn Tx, user: &User, p: Perm, sc: &Scope) -> MiniResult<()> {
    perm::require(tx, user, p, &sc.target())
}

fn can_manage_workspace(tx: &mut dyn Tx, user: &User, sc: &Scope) -> MiniResult<bool> {
    perm::can(
        tx,
        user,
        Perm::ManageWorkspace,
        &Target::Workspace(sc.workspace_id.clone()),
    )
}

/// Whether `user` runs this board: project managers, workspace admins and org owners/admins for a project board,
/// workspace and org admins for a workspace board. Governs the board's setup and the `force` override past blockers.
fn can_manage_board(tx: &mut dyn Tx, user: &User, sc: &Scope) -> MiniResult<bool> {
    if sc.project_id.is_some() {
        perm::can(tx, user, Perm::ManageProject, &sc.target())
    } else {
        can_manage_workspace(tx, user, sc)
    }
}

fn find_task(tx: &mut dyn Tx, id: &str) -> MiniResult<TaskRow> {
    tx.task_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Task not found."))
}

fn validate_milestone(
    tx: &mut dyn Tx,
    sc: &Scope,
    id: Option<String>,
) -> MiniResult<Option<String>> {
    let Some(id) = id.filter(|id| !id.trim().is_empty()) else {
        return Ok(None);
    };
    let milestone = tx
        .milestone_by_id(&id)?
        .ok_or_else(|| MiniError::invalid("That milestone does not exist."))?;
    let scope_matches = milestone.workspace_id == sc.workspace_id
        && (milestone.project_id.is_none() || milestone.project_id == sc.project_id);
    if !scope_matches {
        return Err(MiniError::invalid(
            "The milestone must belong to this workspace or project.",
        ));
    }
    Ok(Some(id))
}

// ---------------------------------------------------------------- boards

fn board_id_for(key: &str) -> String {
    format!("brd_{key}")
}

/// The stored board (or a default one nobody has written to yet) with the columns its setup resolves to.
fn board_with_config(tx: &mut dyn Tx, sc: &Scope) -> MiniResult<(Board, BoardConfig)> {
    let cfg =
        boardcfg::load_board_config(tx, &sc.org_id, &sc.workspace_id, sc.project_id.as_deref())?;
    if let Some(mut b) = tx.board_by_key(&sc.key)? {
        b.columns = cfg.columns.clone();
        return Ok((b, cfg));
    }
    let now = now_ms();
    let b = Board {
        id: board_id_for(&sc.key),
        key: sc.key.clone(),
        org_id: sc.org_id.clone(),
        workspace_id: sc.workspace_id.clone(),
        project_id: sc.project_id.clone(),
        columns: cfg.columns.clone(),
        created_at: now,
        updated_at: now,
    };
    Ok((b, cfg))
}

fn board_or_default(tx: &mut dyn Tx, sc: &Scope) -> MiniResult<Board> {
    Ok(board_with_config(tx, sc)?.0)
}

/// The stored board, created on first use.
fn ensure_board(tx: &mut dyn Tx, sc: &Scope) -> MiniResult<(Board, BoardConfig)> {
    let (b, cfg) = board_with_config(tx, sc)?;
    if tx.board_by_key(&sc.key)?.is_none() {
        tx.insert_board(&b)?;
    }
    Ok((b, cfg))
}

fn board_json(tx: &mut dyn Tx, b: &Board, cfg: &BoardConfig) -> MiniResult<Value> {
    let ws = tx.workspace_by_id(&b.workspace_id)?;
    let project = match &b.project_id {
        Some(p) => tx.project_by_id(p)?,
        None => None,
    };
    Ok(json!({
        "id": b.id,
        "orgId": b.org_id,
        "workspace": ws.map(|w| json!({"id": w.id, "name": w.name})),
        "project": project.map(|p| json!({"id": p.id, "name": p.name})),
        "workspaceId": b.workspace_id,
        "projectId": b.project_id,
        "columns": cfg.columns,
        "fields": cfg.fields,
        "cardFields": cfg.card_fields,
        "template": cfg.template,
        "onboarded": cfg.onboarded,
        "sources": cfg.sources,
        "createdAt": b.created_at,
        "updatedAt": b.updated_at,
    }))
}

/// Active org members who can work on the board (the people tasks can be assigned to).
fn people(tx: &mut dyn Tx, sc: &Scope) -> MiniResult<Vec<Value>> {
    let target = sc.target();
    let mut out = Vec::new();
    for (m, u) in tx.org_members(&sc.org_id)? {
        if m.status != MemberStatus::Active || !perm::can(tx, &u, Perm::WriteTasks, &target)? {
            continue;
        }
        out.push(json!({"id": u.id, "name": u.name, "email": u.email, "role": m.role}));
    }
    out.sort_by(|a, b| {
        a["name"]
            .as_str()
            .map(str::to_lowercase)
            .cmp(&b["name"].as_str().map(str::to_lowercase))
    });
    Ok(out)
}

pub fn get_board(
    tx: &mut dyn Tx,
    user: &User,
    scope: &ScopeRef,
    f: &TaskFilter,
) -> MiniResult<Value> {
    let sc = resolve(tx, scope)?;
    require(tx, user, Perm::ReadTasks, &sc)?;
    let (board, cfg) = board_with_config(tx, &sc)?;
    let assignee = f.assignee()?;
    let field_filter = f
        .field
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(FieldFilter::parse)
        .transpose()?;
    let mut rows: Vec<TaskRow> = Vec::new();
    for t in tx.tasks_for_board(&board.id)? {
        if !f.matches(&t, &user.id, &assignee) {
            continue;
        }
        if let Some(ff) = &field_filter {
            if !ff.matches(&cfg.fields, &t.fields, &user.id)? {
                continue;
            }
        }
        rows.push(t);
    }
    sort_rows(&mut rows, &board.columns);
    let counts: HashMap<String, i64> = tx
        .task_comment_counts(Some(&board.id), None)?
        .into_iter()
        .collect();
    let mut names = Names::default();
    let mut tasks = Vec::with_capacity(rows.len());
    for t in &rows {
        tasks.push(task_json(
            tx,
            user,
            &mut names,
            t,
            counts.get(&t.id).copied().unwrap_or(0),
            &cfg.fields,
        )?);
    }
    let can_write = perm::can(tx, user, Perm::WriteTasks, &sc.target())?;
    let can_manage = can_manage_workspace(tx, user, &sc)?;
    let can_columns = can_manage_board(tx, user, &sc)?;
    let can_org = perm::can(tx, user, Perm::ManageOrg, &Target::Org(sc.org_id.clone()))?;
    Ok(json!({
        "board": board_json(tx, &board, &cfg)?,
        "tasks": tasks,
        "people": people(tx, &sc)?,
        // `columns` is "may change this board's setup" (columns and fields); `force` is "may move a card past its
        // unfinished blockers"; `levels` says where a template may be applied
        "can": {"write": can_write, "delete": can_write && can_manage, "columns": can_columns,
                "force": can_write && can_columns,
                "levels": {"org": can_org, "workspace": can_manage, "project": sc.project_id.is_some() && can_columns}},
    }))
}

/// Replaces the board's columns (ids that already exist keep their tasks). Workspace admins for a workspace
/// board; project managers and workspace admins for a project board. The columns are saved at the board's own
/// level of the Team board setup (see [`crate::appconfig`]); `PUT …/apps/dev.mini.teamboard/config` does the same
/// for columns, fields and the rest.
pub fn put_columns(
    tx: &mut dyn Tx,
    user: &User,
    scope: &ScopeRef,
    input: ColumnsIn,
) -> MiniResult<Value> {
    let sc = resolve(tx, scope)?;
    let needed = if sc.project_id.is_some() {
        Perm::ManageProject
    } else {
        Perm::ManageWorkspace
    };
    require(tx, user, needed, &sc)?;
    if input.columns.is_empty() || input.columns.len() > MAX_COLUMNS {
        return Err(MiniError::invalid(format!(
            "A board has 1–{MAX_COLUMNS} columns."
        )));
    }
    let (board, _) = ensure_board(tx, &sc)?;
    let mut next: Vec<Column> = Vec::new();
    for c in &input.columns {
        let name = clean_short(&c.name, 40, "Column name")?;
        if next.iter().any(|x| x.name.eq_ignore_ascii_case(&name)) {
            return Err(MiniError::invalid(format!(
                "There are two columns called '{name}'."
            )));
        }
        let id = match c.id.as_deref().filter(|i| !i.is_empty()) {
            Some(id) => {
                if !board.columns.iter().any(|b| b.id == id) {
                    return Err(MiniError::invalid(format!("Unknown column '{id}'.")));
                }
                if next.iter().any(|x| x.id == id) {
                    return Err(MiniError::invalid("A column appears twice."));
                }
                id.to_string()
            }
            None => {
                let base = crate::service::slugify(&name);
                let mut id = base.clone();
                let mut n = 2;
                while next.iter().any(|x| x.id == id) || board.columns.iter().any(|x| x.id == id) {
                    id = format!("{base}-{n}");
                    n += 1;
                }
                id
            }
        };
        next.push(Column { id, name });
    }
    let (level, scope_ids) = board_level(&sc);
    let schema = appconfig::app_schema(tx, user, &sc.org_id, boardcfg::TEAMBOARD_ID)?;
    let mut patch = Map::new();
    patch.insert("columns".into(), json!(next));
    let (changed, _) = appconfig::write_level(tx, user, &schema, &scope_ids, level, patch, true)?;
    let (board, cfg) = board_with_config(tx, &sc)?;
    if !changed.is_empty() {
        audit(
            tx,
            &board.org_id,
            user,
            None,
            "board.columns",
            "board",
            &board.id,
            json!({"columns": cfg.columns.iter().map(|c| c.name.clone()).collect::<Vec<_>>(), "workspaceId": board.workspace_id, "projectId": board.project_id}),
        )?;
    }
    Ok(json!({"board": board_json(tx, &board, &cfg)?}))
}

/// The level of the Team board setup a board writes to: the project's for a project board, else the workspace's.
fn board_level(sc: &Scope) -> (Level, ScopeIds) {
    let ids = ScopeIds {
        org_id: sc.org_id.clone(),
        workspace_id: Some(sc.workspace_id.clone()),
        project_id: sc.project_id.clone(),
    };
    (
        if sc.project_id.is_some() {
            Level::Project
        } else {
            Level::Workspace
        },
        ids,
    )
}

// ---------------------------------------------------------------- tasks

/// Applies custom field values (keyed by field id or name) to a task's stored values. Strict: an unknown field,
/// a value of the wrong type or a removed option is `invalid_input` with words that name the choices. `creating`
/// fills in defaults and insists on required fields. Returns the new stored values and the ids that changed.
fn apply_fields(
    tx: &mut dyn Tx,
    sc: &Scope,
    defs: &[FieldDef],
    current: &Map<String, Value>,
    input: Map<String, Value>,
    creating: bool,
) -> MiniResult<(Map<String, Value>, Vec<String>)> {
    let mut next = current.clone();
    let mut changed: Vec<String> = Vec::new();
    if creating {
        for d in defs {
            if let (Some(def), false) = (
                &d.default,
                input.keys().any(|k| {
                    boardcfg::find_field(defs, k)
                        .map(|x| x.id == d.id)
                        .unwrap_or(false)
                }),
            ) {
                next.insert(d.id.clone(), def.clone());
                changed.push(d.id.clone());
            }
        }
    }
    for (key, raw) in input {
        let def = boardcfg::find_field(defs, &key).ok_or_else(|| {
            let names: Vec<&str> = defs.iter().map(|d| d.name.as_str()).collect();
            MiniError::invalid(format!(
                "This board has no field '{key}'.{}",
                if names.is_empty() {
                    " Fields are set up by an admin in the board settings.".to_string()
                } else {
                    format!(" Fields: {}.", names.join(", "))
                }
            ))
        })?;
        let value = match boardcfg::check_value(def, &raw)? {
            Some(v) if def.kind == FieldKind::Person => Some(json!(resolve_person(
                tx,
                sc,
                def,
                v.as_str().unwrap_or("")
            )?)),
            other => other,
        };
        match value {
            None => {
                if def.required && !def.hidden {
                    return Err(MiniError::invalid(format!("{} is required.", def.name)));
                }
                if next.remove(&def.id).is_some() && !changed.contains(&def.id) {
                    changed.push(def.id.clone());
                }
            }
            Some(v) => {
                if next.get(&def.id) != Some(&v) {
                    next.insert(def.id.clone(), v);
                    if !changed.contains(&def.id) {
                        changed.push(def.id.clone());
                    }
                }
            }
        }
    }
    if creating {
        for d in defs.iter().filter(|d| d.required && !d.hidden) {
            if next
                .get(&d.id)
                .and_then(|v| boardcfg::coerce_stored(d, v))
                .is_none()
            {
                return Err(MiniError::invalid(format!("{} is required.", d.name)));
            }
        }
    }
    Ok((next, changed))
}

/// A person field holds a user id. Accepts an id, an email or a name of someone who can work on the board.
fn resolve_person(
    tx: &mut dyn Tx,
    sc: &Scope,
    def: &FieldDef,
    written: &str,
) -> MiniResult<String> {
    let nobody = || {
        MiniError::invalid(format!(
            "{}: '{written}' is not a member of this board.",
            def.name
        ))
    };
    if let Some(u) = tx.user_by_id(written)? {
        let active = tx
            .org_member(&sc.org_id, &u.id)?
            .map(|m| m.status == MemberStatus::Active)
            .unwrap_or(false);
        if active && perm::can(tx, &u, Perm::WriteTasks, &sc.target())? {
            return Ok(u.id);
        }
        return Err(nobody());
    }
    let w = written.trim().to_lowercase();
    let mut found: Vec<String> = Vec::new();
    for p in people(tx, sc)? {
        if p["email"]
            .as_str()
            .map(|e| e.to_lowercase() == w)
            .unwrap_or(false)
            || p["name"]
                .as_str()
                .map(|n| n.to_lowercase() == w)
                .unwrap_or(false)
        {
            found.push(p["id"].as_str().unwrap_or_default().to_string());
        }
    }
    match found.len() {
        1 => Ok(found.remove(0)),
        0 => Err(nobody()),
        _ => Err(MiniError::invalid(format!(
            "{}: more than one person is called '{written}'. Use an email address.",
            def.name
        ))),
    }
}

pub fn create_task(
    tx: &mut dyn Tx,
    user: &User,
    scope: &ScopeRef,
    input: TaskIn,
) -> MiniResult<Value> {
    let sc = resolve(tx, scope)?;
    require(tx, user, Perm::WriteTasks, &sc)?;
    let title = clean_title(&input.title)?;
    let notes = clean_notes(input.notes.as_deref().unwrap_or(""))?;
    let milestone_id = validate_milestone(tx, &sc, input.milestone_id)?;
    let (board, cfg) = ensure_board(tx, &sc)?;
    let column = match input.column.as_deref().filter(|c| !c.is_empty()) {
        Some(c) => valid_column(&board, c)?,
        None => board
            .columns
            .first()
            .map(|c| c.id.clone())
            .ok_or_else(|| MiniError::internal("board without columns"))?,
    };
    let acting_as = input.acting_as.as_ref().map(|a| work::acting_bot(tx, user, &sc.org_id, a)).transpose()?;
    let parent = match input.parent_id.as_deref().filter(|p| !p.is_empty()) {
        Some(p) => Some(work::subtask_parent(tx, user, &sc.org_id, p, acting_as.as_ref())?),
        None if acting_as.is_some() => return Err(MiniError::invalid("A lead bot's task is a subtask of the task it was given: send parentId.")),
        None => None,
    };
    let parent_id = parent.as_ref().map(|p| p.id.clone());
    let (assignee, assignee_label) = validate_assignee(tx, &sc, user, acting_as.as_ref(), input.assignee, None)?;
    let due = input.due.as_deref().map(clean_due).transpose()?.flatten();
    let labels = clean_labels(input.labels.unwrap_or_default())?;
    let risk = input.risk.as_deref().map(Risk::parse).transpose()?.unwrap_or(Risk::Low);
    let via = clean_via(input.via.as_deref())?;
    let via_app = clean_via_app(via.as_deref(), input.via_app.as_deref())?;
    let (fields, _) = apply_fields(
        tx,
        &sc,
        &cfg.fields,
        &Map::new(),
        input.fields.unwrap_or_default(),
        true,
    )?;
    let existing = tx.tasks_for_board(&board.id)?;
    if existing.len() >= MAX_TASKS_PER_BOARD {
        return Err(conflict(format!(
            "This board is full ({MAX_TASKS_PER_BOARD} tasks). Delete finished tasks first."
        )));
    }
    let position = existing
        .iter()
        .filter(|t| t.column_id == column)
        .map(|t| t.position + 1)
        .max()
        .unwrap_or(0);
    let now = now_ms();
    let mut content_by = BTreeSet::from([writer(user, acting_as.as_ref(), via.as_deref(), via_app.as_deref())]);
    let assigned_via = assignee.is_some() && acting_as.is_none() && via.is_some();
    let assigned_app = via_app.clone().filter(|_| assigned_via);
    content_by.extend(parent.iter().flat_map(work::inherited));
    let t = TaskRow {
        id: new_id("tsk"),
        board_id: board.id.clone(),
        org_id: sc.org_id.clone(),
        workspace_id: sc.workspace_id.clone(),
        project_id: sc.project_id.clone(),
        title,
        notes,
        column_id: column,
        position,
        due,
        milestone_id,
        labels,
        created_by: user.id.clone(),
        via,
        created_at: now,
        updated_at: now,
        updated_by: user.id.clone(),
        fields,
        risk,
        approval_status: if risk == Risk::High { "pending" } else { "none" }.into(),
        approved_by: None,
        approved_at: None,
        work: work::starts(assignee.as_ref()),
        assigned_by: assignee.as_ref().and(acting_as.clone().or_else(|| Address::user(&user.id))),
        assigned_via,
        assigned_app,
        content_by,
        assignee,
        assignee_label,
        parent_id,
    };
    tx.insert_task(&t)?;
    let label = event_label(tx, &t)?;
    let detail = json!({
        "title": t.title, "column": column_name(&board, &t.column_id), "workspaceId": t.workspace_id, "projectId": t.project_id,
        "assignee": t.assignee, "assigneeLabel": label, "parentId": t.parent_id,
        "fields": boardcfg::values_out(&cfg.fields, &t.fields),
    });
    audit(
        tx,
        &t.org_id,
        user,
        t.via.as_deref(),
        "task.create",
        "task",
        &t.id,
        detail,
    )?;
    if let Some(a) = &t.assignee {
        assigned(tx, user, t.via.as_deref(), &t, a)?;
    }
    let mut names = Names::default();
    Ok(json!({"task": task_json(tx, user, &mut names, &t, 0, &cfg.fields)?}))
}

pub fn get_task(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let t = find_task(tx, id)?;
    let sc = Scope::of_task(&t);
    require(tx, user, Perm::ReadTasks, &sc)?;
    let cfg =
        boardcfg::load_board_config(tx, &sc.org_id, &sc.workspace_id, sc.project_id.as_deref())?;
    let comments = comments_json(tx, user, &t.id)?;
    let mut names = Names::default();
    let count = comments.len() as i64;
    Ok(
        json!({"task": task_json(tx, user, &mut names, &t, count, &cfg.fields)?, "comments": comments}),
    )
}

pub fn update_task(tx: &mut dyn Tx, user: &User, id: &str, mut p: TaskPatch) -> MiniResult<Value> {
    let mut t = find_task(tx, id)?;
    let was_high_risk = t.risk == Risk::High;
    let sc = Scope::of_task(&t);
    if !perm::can(tx, user, Perm::WriteTasks, &sc.target())? {
        // The one thing a reporting line grants: a manager who can see the board may hand the task to a report. A guest
        // manages nobody, so a manager demoted to guest loses this though the line is still drawn.
        require(tx, user, Perm::ReadTasks, &sc)?;
        let to_report = match p.only_reassigns_to() {
            Some(report) => people::manages(tx, &sc.org_id, &user.id, report)?,
            None => false,
        };
        if !to_report {
            require(tx, user, Perm::WriteTasks, &sc)?;
        }
    }
    discussion::merge_patch(&t,&mut p)?;
    let via = clean_via(p.via.as_deref())?;
    let via_app = clean_via_app(via.as_deref(), p.via_app.as_deref())?;
    let (board, cfg) = board_with_config(tx, &sc)?;
    let from_column = t.column_id.clone();
    let mut fields: Vec<String> = Vec::new();
    let mut approval_relevant_change = false;

    if let Some(title) = &p.title {
        let title = clean_title(title)?;
        if title != t.title {
            t.title = title;
            fields.push("title".into());
            approval_relevant_change = true;
        }
    }
    if let Some(notes) = &p.notes {
        let notes = clean_notes(notes)?;
        if notes != t.notes {
            t.notes = notes;
            fields.push("notes".into());
            approval_relevant_change = true;
        }
    }
    if fields.iter().any(|f| f == "title" || f == "notes") {
        t.content_by.insert(writer(user, None, via.as_deref(), via_app.as_deref()));
    }
    if let Some(risk) = &p.risk {
        let risk = Risk::parse(risk)?;
        if risk != t.risk {
            t.risk = risk;
            fields.push("risk".into());
            approval_relevant_change = true;
        }
    }
    let before = t.assignee.clone();
    let mut reassigned = false;
    if let Some(mut a) = p.assignee {
        // the handle someone else's bot was shown as is that bot, unchanged
        if let (Some(AssigneeIn::Address(sent)), Some(cur)) = (&a, t.assignee.as_ref()) {
            if cur.is_bot() && sent.to_string() == crate::service::bots::hidden_handle(&t.org_id, cur) {
                a = Some(AssigneeIn::Address(cur.clone()));
            }
        }
        // the assignee it has already is not given again: editing a task never needs the right to give its bot work
        let (assignee, label) = validate_assignee(tx, &sc, user, None, a, t.assignee.as_ref())?;
        if assignee != t.assignee || label != t.assignee_label {
            reassigned = assignee != t.assignee;
            t.assignee = assignee;
            t.assignee_label = label;
            fields.push("assignee".into());
        }
    }
    if let Some(d) = &p.due {
        let due = match d {
            Some(d) => clean_due(d)?,
            None => None,
        };
        if due != t.due {
            t.due = due;
            fields.push("due".into());
        }
    }
    if let Some(milestone_id) = p.milestone_id {
        let milestone_id = validate_milestone(tx, &sc, milestone_id)?;
        if milestone_id != t.milestone_id {
            t.milestone_id = milestone_id;
            fields.push("milestoneId".into());
        }
    }
    if let Some(l) = p.labels {
        let labels = clean_labels(l)?;
        if labels != t.labels {
            t.labels = labels;
            fields.push("labels".into());
        }
    }
    if let Some(input) = p.fields {
        let (next, changed) = apply_fields(tx, &sc, &cfg.fields, &t.fields, input, false)?;
        if !changed.is_empty() {
            t.fields = next;
            fields.extend(changed.into_iter().map(|c| format!("field:{c}")));
        }
    }
    let target_column = match p.column.as_deref().filter(|c| !c.is_empty()) {
        Some(c) => valid_column(&board, c)?,
        None => t.column_id.clone(),
    };
    let moved = target_column != t.column_id || p.index.is_some();
    // Finishing past review is a person's call: an agent or app writing for the caller can bring work to Review, never
    // close it out (an agent must not approve its own work).
    if via.is_some()
        && target_column != t.column_id
        && cfg.columns.last().is_some_and(|last| last.id == target_column)
    {
        return Err(MiniError::forbidden(
            "Only a person can move a task to the last column; an agent or app writing for them cannot.",
        )
        .with_detail(json!({"reason": "via_cannot_finish"})));
    }
    if approval_relevant_change && (was_high_risk || t.risk == Risk::High) {
        if t.approval_status == "approved" {
            t.approval_status = if t.risk == Risk::High { "pending" } else { "none" }.into();
        }
        t.approved_by = None;
        t.approved_at = None;
    }
    if target_column != t.column_id
        && board
            .columns
            .first()
            .is_some_and(|first| first.id == from_column)
        && board
            .columns
            .first()
            .is_some_and(|first| first.id != target_column)
        // `force` is the override of a person who runs the board (project manager, workspace or org admin). An agent or
        // app writing for them cannot use it, and anyone else who sends it gets the same answer as without it.
        && !(p.force && via.is_none() && can_manage_board(tx, user, &sc)?)
    {
        let (_, blocked, blockers) = dependency_details(tx, user, &t)?;
        if blocked {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                "This task is blocked by unfinished dependencies.",
            )
            .with_detail(json!({"reason": "blocked_by_dependencies", "blockers": blockers})));
        }
    }
    if target_column != t.column_id {
        fields.push("column".into());
    } else if p.index.is_some() {
        fields.push("order".into());
    }

    if !fields.is_empty() {
        t.updated_at = now_ms();
        t.updated_by = user.id.clone();
        tx.update_task(&t)?;
    }
    if reassigned {
        // A new assignee starts over: a bot's work is queued again for its owner's host, anything earlier is dropped.
        t.assigned_by = t.assignee.as_ref().and(Address::user(&user.id));
        t.assigned_via = t.assigned_by.is_some() && via.is_some();
        t.assigned_app = via_app.clone().filter(|_| t.assigned_via);
        t.work = work::starts(t.assignee.as_ref());
        tx.set_task_assignment(&t.id, t.assigned_by.as_ref(), t.assigned_via, t.assigned_app.as_deref(), t.work.as_ref())?;
    }
    if moved {
        reposition(tx, &board, &t.id, &target_column, p.index)?;
        t.column_id = target_column.clone();
    }
    if !fields.is_empty() {
        let only_move = fields.iter().all(|f| f == "column" || f == "order");
        let (action, detail) = if only_move {
            (
                "task.move",
                json!({"title": t.title, "from": column_name(&board, &from_column), "to": column_name(&board, &t.column_id), "workspaceId": t.workspace_id, "projectId": t.project_id}),
            )
        } else {
            (
                "task.update",
                json!({"title": t.title, "fields": fields, "from": column_name(&board, &from_column), "to": column_name(&board, &t.column_id), "workspaceId": t.workspace_id, "projectId": t.project_id}),
            )
        };
        // an agent's move is recorded as the caller's, naming the agent that made it
        audit(tx, &t.org_id, user, via.as_deref(), action, "task", &t.id, detail)?;
    }
    if let Some(a) = t.assignee.as_ref().filter(|a| before.as_ref() != Some(*a)) {
        assigned(tx, user, None, &t, a)?;
    }
    let t = find_task(tx, &t.id)?;
    let count = tx.task_comments(&t.id)?.len() as i64;
    let mut names = Names::default();
    Ok(json!({"task": task_json(tx, user, &mut names, &t, count, &cfg.fields)?}))
}

fn dependency_cycle(
    tx: &mut dyn Tx,
    org_id: &str,
    task_id: &str,
    blocker_id: &str,
) -> MiniResult<bool> {
    // The org-wide graph, not just this board's task edges: a loop can run out through a cross-project dependency
    // (a portfolio edge) and back, or through a milestone that waits on its tasks.
    let mut graph = crate::service::portfolio::org_dependency_graph(tx, org_id)?;
    for edges in graph.values_mut() {
        edges.sort();
    }
    let node = crate::service::portfolio::node;
    let (task_id, blocker_id) = (node("task", task_id), node("task", blocker_id));
    let mut queue = VecDeque::from([blocker_id]);
    let mut seen = HashSet::new();
    while let Some(next) = queue.pop_front() {
        if next == task_id {
            return Ok(true);
        }
        if !seen.insert(next.clone()) {
            continue;
        }
        if seen.len() > 100_000 {
            return Err(MiniError::invalid(
                "The dependency graph is too large to safely validate.",
            ));
        }
        if let Some(edges) = graph.get(&next) {
            for edge in edges {
                if !seen.contains(edge) {
                    queue.push_back(edge.clone());
                }
            }
        }
    }
    Ok(false)
}

fn dependency_task_result(tx: &mut dyn Tx, user: &User, task: &TaskRow) -> MiniResult<Value> {
    let scope = Scope::of_task(task);
    let cfg = boardcfg::load_board_config(
        tx,
        &scope.org_id,
        &scope.workspace_id,
        scope.project_id.as_deref(),
    )?;
    let count = tx.task_comments(&task.id)?.len() as i64;
    let mut names = Names::default();
    Ok(json!({"task": task_json(tx, user, &mut names, task, count, &cfg.fields)?}))
}

pub fn add_dependency(
    tx: &mut dyn Tx,
    user: &User,
    id: &str,
    input: DependencyIn,
) -> MiniResult<Value> {
    let task = find_task(tx, id)?;
    let task_scope = Scope::of_task(&task);
    require(tx, user, Perm::WriteTasks, &task_scope)?;
    if input.depends_on_task_id == task.id {
        return Err(MiniError::invalid("A task cannot depend on itself.")
            .with_detail(json!({"reason": "dependency_cycle"})));
    }
    let blocker = find_task(tx, &input.depends_on_task_id)?;
    let blocker_scope = Scope::of_task(&blocker);
    require(tx, user, Perm::ReadTasks, &blocker_scope)?;
    if blocker.org_id != task.org_id {
        return Err(MiniError::invalid(
            "Both tasks must belong to the same organization.",
        ));
    }
    // First slice: a dependency stays on one board (one project, or one workspace's own tasks); no cross-project graph.
    if blocker.board_id != task.board_id {
        return Err(MiniError::invalid("Both tasks must be on the same board.")
            .with_detail(json!({"reason": "dependency_cross_board"})));
    }
    if tx
        .task_dependencies(&task.id)?
        .iter()
        .any(|(_, depends_on)| depends_on == &blocker.id)
    {
        return dependency_task_result(tx, user, &task);
    }
    if tx.task_dependency_count(&task.id)? >= MAX_DEPENDENCIES_PER_TASK as i64 {
        return Err(MiniError::invalid(format!(
            "A task can have at most {MAX_DEPENDENCIES_PER_TASK} dependencies."
        ))
        .with_detail(json!({"reason": "dependency_limit"})));
    }
    if dependency_cycle(tx, &task.org_id, &task.id, &blocker.id)? {
        return Err(MiniError::invalid("This dependency would create a cycle.")
            .with_detail(json!({"reason": "dependency_cycle"})));
    }
    tx.insert_task_dependency(&task.id, &blocker.id, &user.id, now_ms())?;
    let mut updated = task;
    updated.updated_at = now_ms();
    updated.updated_by = user.id.clone();
    tx.update_task(&updated)?;
    audit(
        tx,
        &updated.org_id,
        user,
        None,
        "task.dependency.add",
        "task",
        &updated.id,
        json!({"dependsOnTaskId": blocker.id, "workspaceId": updated.workspace_id, "projectId": updated.project_id}),
    )?;
    dependency_task_result(tx, user, &updated)
}

pub fn remove_dependency(
    tx: &mut dyn Tx,
    user: &User,
    id: &str,
    dependency_id: &str,
) -> MiniResult<Value> {
    let mut task = find_task(tx, id)?;
    let task_scope = Scope::of_task(&task);
    require(tx, user, Perm::WriteTasks, &task_scope)?;
    let blocker = find_task(tx, dependency_id)?;
    require(tx, user, Perm::ReadTasks, &Scope::of_task(&blocker))?;
    if task.org_id != blocker.org_id {
        return Err(MiniError::not_found("Dependency not found."));
    }
    if !tx
        .task_dependencies(&task.id)?
        .iter()
        .any(|(_, depends_on)| depends_on == dependency_id)
    {
        return Err(MiniError::not_found("Dependency not found."));
    }
    tx.delete_task_dependency(&task.id, dependency_id)?;
    task.updated_at = now_ms();
    task.updated_by = user.id.clone();
    tx.update_task(&task)?;
    audit(
        tx,
        &task.org_id,
        user,
        None,
        "task.dependency.remove",
        "task",
        &task.id,
        json!({"dependsOnTaskId": blocker.id, "workspaceId": task.workspace_id, "projectId": task.project_id}),
    )?;
    dependency_task_result(tx, user, &task)
}

/// Moves every task of `from` to the end of `to` on one board (a template dropped a column), keeping their order.
pub(crate) fn move_column_tasks(
    tx: &mut dyn Tx,
    board_id: &str,
    from: &str,
    to: &str,
) -> MiniResult<()> {
    let rows = tx.tasks_for_board(board_id)?;
    let mut next = rows
        .iter()
        .filter(|t| t.column_id == to)
        .map(|t| t.position + 1)
        .max()
        .unwrap_or(0);
    let mut moving: Vec<&TaskRow> = rows.iter().filter(|t| t.column_id == from).collect();
    moving.sort_by(|a, b| {
        a.position
            .cmp(&b.position)
            .then(a.created_at.cmp(&b.created_at))
    });
    for t in moving {
        tx.set_task_position(&t.id, to, next)?;
        next += 1;
    }
    Ok(())
}

pub fn move_task(tx: &mut dyn Tx, user: &User, id: &str, m: MoveIn) -> MiniResult<Value> {
    update_task(
        tx,
        user,
        id,
        TaskPatch {
            column: Some(m.column),
            index: m.index,
            force: m.force,
            via: m.via,
            via_app: m.via_app,
            ..Default::default()
        },
    )
}

/// Creator or workspace admin (org owners/admins included), and never a guest.
pub fn delete_task(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let t = find_task(tx, id)?;
    let sc = Scope::of_task(&t);
    require(tx, user, Perm::WriteTasks, &sc)?;
    if t.created_by != user.id && !can_manage_workspace(tx, user, &sc)? {
        return Err(MiniError::forbidden(
            "Only the person who created this task or a workspace admin can delete it.",
        ));
    }
    crate::service::decisions::guard_delete(tx, &t)?;
    let board = board_or_default(tx, &sc)?;
    tx.delete_task(&t.id)?;
    compact(tx, &board, &t.column_id)?;
    audit(
        tx,
        &t.org_id,
        user,
        None,
        "task.delete",
        "task",
        &t.id,
        json!({"title": t.title, "column": column_name(&board, &t.column_id), "createdBy": t.created_by, "workspaceId": t.workspace_id, "projectId": t.project_id}),
    )?;
    Ok(json!({"ok": true}))
}

pub fn list_comments(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let t = find_task(tx, id)?;
    require(tx, user, Perm::ReadTasks, &Scope::of_task(&t))?;
    Ok(json!({"comments": comments_json(tx, user, &t.id)?}))
}

pub fn add_comment(tx: &mut dyn Tx, user: &User, id: &str, input: CommentIn) -> MiniResult<Value> {
    let t = find_task(tx, id)?;
    require(tx, user, Perm::WriteTasks, &Scope::of_task(&t))?;
    let body = input.body.trim().to_string();
    if body.is_empty() || body.chars().count() > MAX_COMMENT {
        return Err(MiniError::invalid(format!(
            "A comment is 1–{MAX_COMMENT} characters."
        )));
    }
    let via = clean_via(input.via.as_deref())?;
    let from = match input.from {
        // the caller's own user address is the caller: nothing to record
        Some(a) if !a.is_bot() && a.is_local() && a.owner() == user.id => None,
        Some(a) => {
            a.require_local()?;
            if !a.is_bot() || a.owner() != user.id {
                return Err(MiniError::forbidden("A comment is written as you or as one of your own bots."));
            }
            Some(a)
        }
        None => None,
    };
    let c = TaskComment {
        id: new_id("tcm"),
        task_id: t.id.clone(),
        author_id: user.id.clone(),
        via,
        body,
        created_at: now_ms(),
        from,
    };
    tx.insert_task_comment(&c)?;
    discussion::mentions(tx, user, &t, &c)?;
    // a bot's comment is `via` its name: in the event every board reader hears, only while the org shares bots
    let via = match &c.from {
        Some(a) if a.is_bot() && !crate::service::bots::shared_in(tx, &t.org_id)? => Some(crate::service::bots::HIDDEN_BOT.to_string()),
        _ => c.via.clone(),
    };
    audit(
        tx,
        &t.org_id,
        user,
        via.as_deref(),
        "task.comment",
        "task",
        &t.id,
        json!({"title": t.title, "commentId": c.id, "workspaceId": t.workspace_id, "projectId": t.project_id, "from": c.from}),
    )?;
    let mut names = Names::default();
    Ok(json!({"comment": comment_json(tx, user, &mut names, &c)?}))
}

/// Tasks across every board in an org that the caller can read (the "My tasks" view).
pub fn org_tasks(tx: &mut dyn Tx, user: &User, org: &str, f: &TaskFilter) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let assignee = f.assignee()?;
    let exact = match &assignee {
        Some(AssigneeFilter::Me) => Address::user(&user.id),
        Some(AssigneeFilter::Address(a)) => Some(a.clone()),
        _ => None,
    };
    let rows = tx.tasks_for_org(&org.id, exact.as_ref())?;
    let counts: HashMap<String, i64> = tx
        .task_comment_counts(None, Some(&org.id))?
        .into_iter()
        .collect();
    let mut readable: HashMap<String, bool> = HashMap::new();
    let mut boards: HashMap<String, (Board, BoardConfig)> = HashMap::new();
    let mut names = Names::default();
    let mut ws_names: HashMap<String, String> = HashMap::new();
    let mut project_names: HashMap<String, String> = HashMap::new();
    let mut out: Vec<(i64, usize, Value)> = Vec::new();
    for t in rows.iter().filter(|t| f.matches(t, &user.id, &assignee)) {
        let sc = Scope::of_task(t);
        let ok = match readable.get(&sc.key) {
            Some(v) => *v,
            None => {
                let v = perm::can(tx, user, Perm::ReadTasks, &sc.target())?;
                readable.insert(sc.key.clone(), v);
                v
            }
        };
        if !ok {
            continue;
        }
        if !boards.contains_key(&t.board_id) {
            let b = board_with_config(tx, &sc)?;
            boards.insert(t.board_id.clone(), b);
        }
        let (board, cfg) = &boards[&t.board_id];
        let col_idx = board
            .columns
            .iter()
            .position(|c| c.id == t.column_id)
            .unwrap_or(usize::MAX);
        let mut v = task_json(
            tx,
            user,
            &mut names,
            t,
            counts.get(&t.id).copied().unwrap_or(0),
            &cfg.fields,
        )?;
        if !ws_names.contains_key(&t.workspace_id) {
            let n = tx
                .workspace_by_id(&t.workspace_id)?
                .map(|w| w.name)
                .unwrap_or_default();
            ws_names.insert(t.workspace_id.clone(), n);
        }
        let project = match &t.project_id {
            Some(p) => {
                if !project_names.contains_key(p) {
                    let n = tx.project_by_id(p)?.map(|x| x.name).unwrap_or_default();
                    project_names.insert(p.clone(), n);
                }
                Some(json!({"id": p, "name": project_names[p]}))
            }
            None => None,
        };
        v["scope"] = json!({"workspace": {"id": t.workspace_id, "name": ws_names[&t.workspace_id]}, "project": project});
        v["columnName"] = json!(column_name(board, &t.column_id));
        // the last column of a board is its "done" column
        v["done"] = json!(board
            .columns
            .last()
            .map(|c| c.id == t.column_id)
            .unwrap_or(false));
        out.push((t.created_at, col_idx, v));
    }
    out.sort_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0)));
    Ok(json!({"tasks": out.into_iter().map(|(_, _, v)| v).collect::<Vec<_>>()}))
}

// ---------------------------------------------------------------- ordering

fn sort_rows(rows: &mut [TaskRow], columns: &[Column]) {
    let idx = |id: &str| {
        columns
            .iter()
            .position(|c| c.id == id)
            .unwrap_or(usize::MAX)
    };
    rows.sort_by(|a, b| {
        idx(&a.column_id)
            .cmp(&idx(&b.column_id))
            .then(a.position.cmp(&b.position))
            .then(a.created_at.cmp(&b.created_at))
    });
}

/// New order of `ids` once `id` is placed at `index` (clamped; `None` = the end).
pub fn place(ids: &[String], id: &str, index: Option<usize>) -> Vec<String> {
    let mut out: Vec<String> = ids.iter().filter(|i| i.as_str() != id).cloned().collect();
    let at = index.map(|i| i.min(out.len())).unwrap_or(out.len());
    out.insert(at, id.to_string());
    out
}

/// Puts `id` into `column` at `index` and renumbers the columns it touches 0..n.
fn reposition(
    tx: &mut dyn Tx,
    board: &Board,
    id: &str,
    column: &str,
    index: Option<usize>,
) -> MiniResult<()> {
    let mut rows = tx.tasks_for_board(&board.id)?;
    sort_rows(&mut rows, &board.columns);
    let moving = rows
        .iter()
        .find(|t| t.id == id)
        .cloned()
        .ok_or_else(|| MiniError::not_found("Task not found."))?;
    let dest: Vec<String> = rows
        .iter()
        .filter(|t| t.column_id == column)
        .map(|t| t.id.clone())
        .collect();
    for (i, tid) in place(&dest, id, index).iter().enumerate() {
        let cur = rows.iter().find(|t| &t.id == tid);
        if cur
            .map(|t| t.position != i as i64 || t.column_id != column)
            .unwrap_or(true)
        {
            tx.set_task_position(tid, column, i as i64)?;
        }
    }
    if moving.column_id != column {
        compact(tx, board, &moving.column_id)?;
    }
    Ok(())
}

/// Renumbers a column 0..n after a task left it.
fn compact(tx: &mut dyn Tx, board: &Board, column: &str) -> MiniResult<()> {
    let mut rows: Vec<TaskRow> = tx
        .tasks_for_board(&board.id)?
        .into_iter()
        .filter(|t| t.column_id == column)
        .collect();
    rows.sort_by(|a, b| {
        a.position
            .cmp(&b.position)
            .then(a.created_at.cmp(&b.created_at))
    });
    for (i, t) in rows.iter().enumerate() {
        if t.position != i as i64 {
            tx.set_task_position(&t.id, column, i as i64)?;
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- validation

fn clean_short(s: &str, max: usize, what: &str) -> MiniResult<String> {
    let s = s.trim();
    if s.is_empty() || s.chars().count() > max || s.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid(format!(
            "{what} must be 1–{max} characters."
        )));
    }
    Ok(s.to_string())
}

pub fn clean_title(s: &str) -> MiniResult<String> {
    clean_short(s, MAX_TITLE, "A task title")
}

fn clean_notes(s: &str) -> MiniResult<String> {
    let s = s.trim_end();
    if s.chars().count() > MAX_NOTES
        || s.chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t' && c != '\r')
    {
        return Err(MiniError::invalid(format!(
            "Notes can be up to {MAX_NOTES} characters."
        )));
    }
    Ok(s.to_string())
}

pub fn clean_labels(labels: Vec<String>) -> MiniResult<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for l in labels {
        let l = clean_short(&l, 24, "A label")?;
        if !out.iter().any(|x| x.eq_ignore_ascii_case(&l)) {
            out.push(l);
        }
    }
    if out.len() > MAX_LABELS {
        return Err(MiniError::invalid(format!(
            "A task can have up to {MAX_LABELS} labels."
        )));
    }
    Ok(out)
}

fn clean_via(via: Option<&str>) -> MiniResult<Option<String>> {
    match via.map(str::trim).filter(|v| !v.is_empty()) {
        None => Ok(None),
        Some(v) => clean_short(v, 60, "The agent name").map(Some),
    }
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ => {
            if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 {
                29
            } else {
                28
            }
        }
    }
}

/// `YYYY-MM-DD` of a real calendar date; an empty string clears the date.
pub fn clean_due(s: &str) -> MiniResult<Option<String>> {
    let s = s.trim();
    if s.is_empty() {
        return Ok(None);
    }
    let bad = || MiniError::invalid("A due date looks like 2026-11-30.");
    let b = s.as_bytes();
    if b.len() != 10
        || b[4] != b'-'
        || b[7] != b'-'
        || !s
            .chars()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
    {
        return Err(bad());
    }
    let (y, m, d): (i64, i64, i64) = (
        s[0..4].parse().map_err(|_| bad())?,
        s[5..7].parse().map_err(|_| bad())?,
        s[8..10].parse().map_err(|_| bad())?,
    );
    if !(1970..=2200).contains(&y) || !(1..=12).contains(&m) || d < 1 || d > days_in_month(y, m) {
        return Err(bad());
    }
    Ok(Some(s.to_string()))
}

/// `YYYY-MM-DD` (UTC) for a unix-ms timestamp, shifted by `days`.
pub fn date_after(now: i64, days: i64) -> String {
    let z = now.div_euclid(86_400_000) + days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", if m <= 2 { y + 1 } else { y }, m, d)
}

fn valid_column(board: &Board, id: &str) -> MiniResult<String> {
    board
        .columns
        .iter()
        .find(|c| c.id == id)
        .map(|c| c.id.clone())
        .ok_or_else(|| {
            MiniError::invalid(format!(
                "This board has no column '{id}'. Columns: {}.",
                board
                    .columns
                    .iter()
                    .map(|c| c.id.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            ))
        })
}

fn column_name(board: &Board, id: &str) -> String {
    board
        .columns
        .iter()
        .find(|c| c.id == id)
        .map(|c| c.name.clone())
        .unwrap_or_else(|| id.to_string())
}

/// Tells whoever answers for `a` that the task is theirs now: an `org_notifications` row (none when they assigned it
/// themselves, their own bots included) and a `task.assign` audit row that the event hub announces as `task.assigned`
/// to the task's scope. The assignee is always in that audience: they, or the bot's owner, can at least read the board.
fn assigned(tx: &mut dyn Tx, user: &User, via: Option<&str>, t: &TaskRow, a: &Address) -> MiniResult<()> {
    let owner = a.owner();
    if owner != user.id {
        tx.notification_put(&t.org_id, NotificationAbout::TaskAssigned { task: &t.id, assignee: a }, &owner, &user.id, &t.title)?;
    }
    let detail = json!({
        "title": t.title, "assignee": a, "assigneeLabel": event_label(tx, t)?, "owner": owner,
        "workspaceId": t.workspace_id, "projectId": t.project_id,
    });
    audit(tx, &t.org_id, user, via, "task.assign", "task", &t.id, detail)
}

/// The assignee's label in an event or audit row, which every reader of the board (and the org's admins) sees: a bot's name
/// only while the org shares bots.
pub(crate) fn event_label(tx: &mut dyn Tx, t: &TaskRow) -> MiniResult<Option<String>> {
    Ok(match &t.assignee {
        Some(a) if a.is_bot() && !crate::service::bots::shared_in(tx, &t.org_id)? => Some(crate::service::bots::HIDDEN_BOT.to_string()),
        _ => t.assignee_label.clone(),
    })
}

/// The stored `(assignee, assignee_label)` for what the request asked. A person must be an active member who can work on the
/// board, or one of the caller's reports (directly or not) who can see it while the caller can too and is not a guest. A bot
/// must be registered (`org_bot_members`) and is called by its registered name, and its owner must be able to work on the
/// board; whose work it then starts on at once is its `accepts_from` (decided when the work runs, `work::trust`).
/// A lead bot (`acting_as`) assigns only its owner's other registered bots.
fn validate_assignee(
    tx: &mut dyn Tx,
    sc: &Scope,
    user: &User,
    acting_as: Option<&Address>,
    a: Option<AssigneeIn>,
    current: Option<&Address>,
) -> MiniResult<(Option<Address>, Option<String>)> {
    let lead_only = || MiniError::invalid("A lead bot assigns work only to its owner's other registered bots.");
    let a = match a {
        None => return Ok((None, None)),
        Some(AssigneeIn::Legacy(_)) if acting_as.is_some() => return Err(lead_only()),
        Some(AssigneeIn::Legacy(name)) => return Ok((None, Some(clean_short(&name, 60, "The agent name")?))),
        Some(AssigneeIn::Address(a)) => a,
    };
    a.require_local()?;
    if acting_as.is_some_and(|lead| !a.is_bot() || a.owner() != user.id || &a == lead) {
        return Err(lead_only());
    }
    let u = tx
        .user_by_id(&a.owner())?
        .ok_or_else(|| MiniError::invalid(if a.is_bot() { "That bot's owner does not exist." } else { "That person does not exist." }))?;
    let active = tx
        .org_member(&sc.org_id, &u.id)?
        .map(|m| m.status == MemberStatus::Active)
        .unwrap_or(false);
    let target = sc.target();
    let works_here = perm::can(tx, &u, Perm::WriteTasks, &target)?;
    let managed = !works_here
        && !a.is_bot()
        && perm::can(tx, &u, Perm::ReadTasks, &target)?
        && perm::can(tx, user, Perm::ReadTasks, &target)?
        && people::manages(tx, &sc.org_id, &user.id, &u.id)?;
    if !active || !(works_here || managed) {
        let who = if a.is_bot() { format!("Bots of {}", u.name) } else { u.name.clone() };
        return Err(MiniError::invalid(format!("{who} cannot work on this board: {} is not a member of it.", u.name)));
    }
    if !a.is_bot() {
        return Ok((Some(a), None));
    }
    // Someone else's bot is theirs alone unless the org shares bots (docs/design/company-and-federation.md § 2, Decisions).
    // Said the same whether it is registered or not, so the refusal tells nothing about another person's bots.
    if a.owner() != user.id && current != Some(&a) && !crate::service::bots::shared_in(tx, &sc.org_id)? {
        return Err(MiniError::invalid("Bots are not shared in this organization: only their owner gives them work.").with_detail(json!({"code": "bot_not_shared"})));
    }
    let member = tx.bot_member(&sc.org_id, &a)?.ok_or_else(|| {
        MiniError::invalid(format!("That bot of {} is not registered to take work: its owner turns on \"Can take work\" in Bot Studio.", u.name))
            .with_detail(json!({"code": "bot_not_registered"}))
    })?;
    // its owner's rule says it never takes work from colleagues
    if a.owner() != user.id && current != Some(&a) && member.colleagues == StartRule::Never {
        return Err(MiniError::invalid(format!("{}'s bot {} does not take work from colleagues.", u.name, member.name)).with_detail(json!({"code": "bot_not_accepting"})));
    }
    Ok((Some(a), Some(member.name)))
}

// ---------------------------------------------------------------- json and audit

#[derive(Default)]
struct Names {
    users: HashMap<String, Value>,
    shared: HashMap<String, bool>,
}

impl Names {
    /// What `reader` is shown for a bot in `org`: its name, or "A bot" when it is someone else's and bots are not shared.
    fn bot(&mut self, tx: &mut dyn Tx, reader: &str, org: &str, bot: &Address, name: String) -> MiniResult<String> {
        if bot.owner() == reader {
            return Ok(name);
        }
        let shared = match self.shared.get(org) {
            Some(s) => *s,
            None => {
                let s = crate::service::bots::shared_in(tx, org)?;
                self.shared.insert(org.to_string(), s);
                s
            }
        };
        Ok(if shared { name } else { crate::service::bots::HIDDEN_BOT.to_string() })
    }

    /// Does `org` hide its people's bots from each other (bots not shared)?
    fn hides(&mut self, tx: &mut dyn Tx, org: &str) -> MiniResult<bool> {
        if let Some(s) = self.shared.get(org) {
            return Ok(!*s);
        }
        let s = crate::service::bots::shared_in(tx, org)?;
        self.shared.insert(org.to_string(), s);
        Ok(!s)
    }

    fn user(&mut self, tx: &mut dyn Tx, id: &str) -> MiniResult<Value> {
        if let Some(v) = self.users.get(id) {
            return Ok(v.clone());
        }
        let v = crate::service::user_brief(tx, id)?;
        self.users.insert(id.to_string(), v.clone());
        Ok(v)
    }
}

/// What to call the assignee: a person's name, a bot's label (else its id; "A bot" to anyone but its owner while bots are not
/// shared), or a free-text agent's name.
fn assignee_label(tx: &mut dyn Tx, reader: &User, names: &mut Names, t: &TaskRow) -> MiniResult<Option<String>> {
    Ok(match &t.assignee {
        Some(Address::User { id, .. }) => names.user(tx, id)?["name"].as_str().map(String::from),
        Some(a @ Address::Bot { bot, .. }) => Some(names.bot(tx, &reader.id, &t.org_id, a, t.assignee_label.clone().unwrap_or_else(|| bot.clone()))?),
        Some(Address::System(_)) | None => t.assignee_label.clone(),
    })
}

fn dependency_details(
    tx: &mut dyn Tx,
    user: &User,
    task: &TaskRow,
) -> MiniResult<(Vec<Value>, bool, Vec<Value>)> {
    let mut visible = Vec::new();
    let mut blockers = Vec::new();
    let mut blocked = false;
    let mut last_columns: HashMap<String, String> = HashMap::new();
    for (_, blocker_id) in tx.task_dependencies(&task.id)? {
        let Some(blocker) = tx.task_by_id(&blocker_id)? else {
            continue;
        };
        let last = if let Some(last) = last_columns.get(&blocker.board_id) {
            last.clone()
        } else {
            let cfg = boardcfg::load_board_config(
                tx,
                &blocker.org_id,
                &blocker.workspace_id,
                blocker.project_id.as_deref(),
            )?;
            let last = cfg.columns.last().map(|c| c.id.clone()).unwrap_or_default();
            last_columns.insert(blocker.board_id.clone(), last.clone());
            last
        };
        let done = !last.is_empty() && blocker.column_id == last;
        if !done {
            blocked = true;
        }
        let sc = Scope::of_task(&blocker);
        if perm::can(tx, user, Perm::ReadTasks, &sc.target())? {
            let value = json!({"id": blocker.id, "title": blocker.title, "done": done});
            visible.push(value.clone());
            if !done {
                blockers.push(json!({"id": blocker.id, "title": blocker.title}));
            }
        }
    }
    Ok((visible, blocked, blockers))
}

fn task_json(
    tx: &mut dyn Tx,
    user: &User,
    names: &mut Names,
    t: &TaskRow,
    comments: i64,
    defs: &[FieldDef],
) -> MiniResult<Value> {
    let created_by = names.user(tx, &t.created_by)?;
    let assignee_label = assignee_label(tx, user, names, t)?;
    let (blocked_by, blocked, _) = dependency_details(tx, user, t)?;
    Ok(json!({
        "id": t.id,
        "boardId": t.board_id,
        "orgId": t.org_id,
        "workspaceId": t.workspace_id,
        "projectId": t.project_id,
        "title": t.title,
        "notes": t.notes,
        "column": t.column_id,
        "order": t.position,
        "assignee": shown_address(tx, names, user, &t.org_id, t.assignee.as_ref())?,
        "assigneeLabel": assignee_label,
        "due": t.due,
        "milestoneId": t.milestone_id,
        "labels": t.labels,
        "fields": boardcfg::values_out(defs, &t.fields),
        "createdBy": {"id": created_by["id"], "name": created_by["name"]},
        "via": t.via,
        "createdAt": t.created_at,
        "updatedAt": t.updated_at,
        "commentCount": comments,
        "blockedBy": blocked_by,
        "blocked": blocked,
        "risk": t.risk,
        "approvalStatus": t.approval_status,
        "approvedBy": t.approved_by,
        "approvedAt": t.approved_at,
        "work": t.work.as_ref().map(work::json),
        "assignedBy": shown_address(tx, names, user, &t.org_id, t.assigned_by.as_ref())?,
        "parentId": t.parent_id,
    }))
}

/// An address as `reader` is shown it: someone else's bot is a handle while the org does not share bots.
fn shown_address(tx: &mut dyn Tx, names: &mut Names, reader: &User, org: &str, a: Option<&Address>) -> MiniResult<Value> {
    Ok(match a {
        Some(b) if b.is_bot() && b.owner() != reader.id && names.hides(tx, org)? => json!(crate::service::bots::hidden_handle(org, b)),
        other => json!(other),
    })
}

fn comment_json(tx: &mut dyn Tx, reader: &User, names: &mut Names, c: &TaskComment) -> MiniResult<Value> {
    let a = names.user(tx, &c.author_id)?;
    // A bot's comment says which bot: its registered name, else its id (the author is still its owner, who answers for it);
    // "A bot" to anyone but its owner while bots are not shared.
    let (from_name, via) = match &c.from {
        Some(addr @ Address::Bot { bot, .. }) => {
            let org = tx.task_by_id(&c.task_id)?.map(|t| t.org_id).unwrap_or_default();
            let name = tx.bot_member(&org, addr)?.map(|m| m.name).unwrap_or_else(|| bot.clone());
            let shown = names.bot(tx, &reader.id, &org, addr, name)?;
            // its `via` is the bot's name as well
            let via = if shown == crate::service::bots::HIDDEN_BOT { Some(shown.clone()) } else { c.via.clone() };
            (Some(shown), via)
        }
        _ => (None, c.via.clone()),
    };
    // someone else's bot while bots are not shared: a handle for it, and its owner (who answers for its words) unnamed
    let org = match &c.from {
        Some(a) if a.is_bot() && a.owner() != reader.id => tx.task_by_id(&c.task_id)?.map(|t| t.org_id),
        _ => None,
    };
    let hidden = match (&org, &c.from) {
        (Some(org), Some(a)) => crate::service::bots::hidden_from(tx, &reader.id, org, a)?,
        _ => false,
    };
    let (author, from) = match (hidden, &org, &c.from) {
        (true, Some(org), Some(a)) => (json!({"id": null, "name": crate::service::bots::HIDDEN_BOT}), json!(crate::service::bots::hidden_handle(org, a))),
        _ => (json!({"id": a["id"], "name": a["name"]}), json!(c.from)),
    };
    Ok(
        json!({"id": c.id, "taskId": c.task_id, "author": author, "via": via, "from": from, "fromName": from_name, "body": c.body, "createdAt": c.created_at, "thread":tx.discussion_meta(&c.id)?}),
    )
}

fn comments_json(tx: &mut dyn Tx, reader: &User, task_id: &str) -> MiniResult<Vec<Value>> {
    let mut names = Names::default();
    let mut out = Vec::new();
    for c in tx.task_comments(task_id)? {
        out.push(comment_json(tx, reader, &mut names, &c)?);
    }
    Ok(out)
}

/// A task row's detail about a bot (`assignee`, or a comment's `from`) while the org does not share bots: `botHidden` and the
/// bot's `owner`, so the event hub gives the owner the event in full and every other board reader one with the bot hidden
/// (`events::hide_bot`).
pub(crate) fn mark_hidden_bot(tx: &mut dyn Tx, org_id: &str, detail: &mut Value) -> MiniResult<()> {
    let bot = ["assignee", "from"].iter().find_map(|k| detail.get(*k).cloned().and_then(|v| serde_json::from_value::<Address>(v).ok()).filter(Address::is_bot));
    if let (Some(bot), Some(o)) = (bot, detail.as_object_mut()) {
        if !crate::service::bots::shared_in(tx, org_id)? {
            o.insert("botHidden".into(), json!(true));
            o.insert("owner".into(), json!(bot.owner()));
        }
    }
    Ok(())
}

/// One audit row per change. `via` (an agent acting for the person) goes into the detail; the actor
/// stays the person, who is accountable for what their agent does.
#[allow(clippy::too_many_arguments)]
fn audit(
    tx: &mut dyn Tx,
    org_id: &str,
    user: &User,
    via: Option<&str>,
    action: &str,
    target_kind: &str,
    target_id: &str,
    mut detail: Value,
) -> MiniResult<()> {
    if let (Some(v), Some(o)) = (via, detail.as_object_mut()) {
        o.insert("via".into(), json!(v));
    }
    mark_hidden_bot(tx, org_id, &mut detail)?;
    tx.insert_audit(&AuditRow {
        id: new_id("aud"),
        org_id: Some(org_id.into()),
        actor_user_id: Some(user.id.clone()),
        actor_kind: "user".into(),
        action: action.into(),
        target_kind: target_kind.into(),
        target_id: target_id.into(),
        detail,
        at: now_ms(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn place_inserts_and_clamps() {
        assert_eq!(
            place(&ids(&["a", "b", "c"]), "x", Some(1)),
            ids(&["a", "x", "b", "c"])
        );
        assert_eq!(
            place(&ids(&["a", "b", "c"]), "x", None),
            ids(&["a", "b", "c", "x"])
        );
        assert_eq!(
            place(&ids(&["a", "b", "c"]), "x", Some(99)),
            ids(&["a", "b", "c", "x"])
        );
        // moving inside the column: the task is removed first, then inserted
        assert_eq!(
            place(&ids(&["a", "b", "c"]), "a", Some(2)),
            ids(&["b", "c", "a"])
        );
        assert_eq!(
            place(&ids(&["a", "b", "c"]), "c", Some(0)),
            ids(&["c", "a", "b"])
        );
    }

    #[test]
    fn due_dates_are_real_dates() {
        assert_eq!(
            clean_due("2026-11-30").unwrap().as_deref(),
            Some("2026-11-30")
        );
        assert_eq!(clean_due("  ").unwrap(), None);
        assert!(clean_due("2026-02-30").is_err());
        assert!(clean_due("2024-02-29").is_ok());
        assert!(clean_due("2025-02-29").is_err());
        assert!(clean_due("11/30/2026").is_err());
        assert!(clean_due("2026-13-01").is_err());
        assert!(clean_due("2026-1-01").is_err());
    }

    #[test]
    fn dates_from_unix_ms() {
        assert_eq!(date_after(0, 0), "1970-01-01");
        assert_eq!(date_after(0, 59), "1970-03-01");
        assert_eq!(date_after(1_782_864_000_000, 0), "2026-07-01");
        assert_eq!(date_after(1_782_864_000_000, 30), "2026-07-31");
        assert_eq!(date_after(1_798_675_200_000, 2), "2027-01-02");
    }

    #[test]
    fn labels_are_trimmed_deduped_and_capped() {
        assert_eq!(
            clean_labels(vec![" Docs ".into(), "docs".into(), "Agent".into()]).unwrap(),
            ids(&["Docs", "Agent"])
        );
        assert!(clean_labels(vec!["".into()]).is_err());
        assert!(clean_labels((0..9).map(|i| format!("l{i}")).collect()).is_err());
    }

    #[test]
    fn filter_parses_assignees() {
        let f = |a: &str| {
            TaskFilter {
                assignee: Some(a.into()),
                ..Default::default()
            }
            .assignee()
        };
        assert_eq!(f("me").unwrap(), Some(AssigneeFilter::Me));
        assert_eq!(f("bots").unwrap(), Some(AssigneeFilter::Bots));
        assert_eq!(f("agents").unwrap(), Some(AssigneeFilter::Bots), "the old word, for one release");
        assert_eq!(f("mybots").unwrap(), Some(AssigneeFilter::MyBots));
        assert_eq!(f("user:usr_1").unwrap(), Some(AssigneeFilter::Address(Address::user("usr_1").unwrap())));
        assert_eq!(f("bot:usr_1/b").unwrap(), Some(AssigneeFilter::Address(Address::bot("usr_1", "b").unwrap())));
        assert_eq!(f("agent:Release bot").unwrap(), Some(AssigneeFilter::Label("Release bot".into())));
        assert!(f("everyone").is_err());
        assert!(f("user:").is_err());
        assert!(TaskFilter::default().assignee().unwrap().is_none());
    }

    #[test]
    fn assignee_filters_match_addresses_and_free_text_agents() {
        let row = |assignee: Option<Address>, label: Option<&str>| TaskRow {
            id: "t".into(), board_id: "b".into(), org_id: "o".into(), workspace_id: "w".into(), project_id: None, title: "x".into(),
            notes: String::new(), column_id: "todo".into(), position: 0, assignee, assignee_label: label.map(String::from), due: None,
            milestone_id: None, labels: vec![], created_by: "me".into(), via: None, created_at: 0, updated_at: 0, updated_by: "me".into(),
            fields: Map::new(), risk: Risk::Low, approval_status: "none".into(), approved_by: None, approved_at: None,
            work: None, assigned_by: None, assigned_via: false, assigned_app: None, parent_id: None, content_by: Default::default(),
        };
        let mine = row(Some(Address::user("me").unwrap()), None);
        let my_bot = row(Some(Address::bot("me", "triage").unwrap()), Some("Triage"));
        let their_bot = row(Some(Address::bot("you", "triage").unwrap()), None);
        let remote_bot = row(Address::parse("bot:me/triage@other.test"), None);
        let legacy = row(None, Some("Release agent"));
        let nobody = row(None, None);
        let hits = |f: AssigneeFilter| {
            [&mine, &my_bot, &their_bot, &remote_bot, &legacy, &nobody].iter().map(|t| f.matches(t, "me")).collect::<Vec<_>>()
        };
        assert_eq!(hits(AssigneeFilter::Me), [true, false, false, false, false, false]);
        assert_eq!(hits(AssigneeFilter::MyBots), [false, true, false, false, false, false], "a remote bot naming me is not mine");
        assert_eq!(hits(AssigneeFilter::Bots), [false, true, true, true, true, false]);
        assert_eq!(hits(AssigneeFilter::Unassigned), [false, false, false, false, false, true]);
        assert_eq!(hits(AssigneeFilter::Label("Release agent".into())), [false, false, false, false, true, false]);
        assert_eq!(hits(AssigneeFilter::Address(Address::bot("you", "triage").unwrap())), [false, false, true, false, false, false]);
    }

    #[test]
    fn the_old_assignee_objects_are_read_as_addresses_or_labels() {
        let a = |v: Value| serde_json::from_value::<AssigneeIn>(v);
        assert_eq!(a(json!("bot:u/b")).unwrap(), AssigneeIn::Address(Address::bot("u", "b").unwrap()));
        assert_eq!(a(json!({"kind": "user", "id": "u"})).unwrap(), AssigneeIn::Address(Address::user("u").unwrap()));
        assert_eq!(a(json!({"kind": "agent", "name": "Release agent"})).unwrap(), AssigneeIn::Legacy("Release agent".into()));
        assert!(a(json!({"kind": "user", "id": "u@other.test"})).is_err(), "an old-shape id cannot smuggle in a host");
        assert!(a(json!("rahul")).unwrap_err().to_string().contains("not an address"));
        assert!(a(json!({"kind": "team", "id": "x"})).is_err());
        assert!(a(json!(7)).is_err());
    }
}
