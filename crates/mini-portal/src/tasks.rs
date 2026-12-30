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
#[path = "task_given.rs"]
pub mod given;
#[path = "task_deleted.rs"]
pub mod deleted;
#[path = "task_work.rs"]
pub mod work;
#[path = "task_run_control.rs"]
pub mod run_control;

use crate::service::review_coverage::{self, ReviewBinding};
use crate::appconfig::{self, Level, ScopeIds};
use crate::boardcfg::{self, BoardConfig, FieldDef, FieldFilter, FieldKind};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::service::{conflict, double_option, people};
use crate::service::messages::clean_client_id;
use crate::store::sqlite::sent_once::Sent;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap};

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

/// Where a task stands, without its words.
#[derive(Debug, Clone)]
pub struct TaskPlace {
    pub id: String,
    pub board_id: String,
    pub org_id: String,
    pub workspace_id: String,
    pub project_id: Option<String>,
    pub column_id: String,
    pub due: Option<String>,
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
    /// The caller's own key for this task: sent again with it, the same task is answered, not made twice.
    #[serde(default)]
    pub client_id: Option<String>,
}

/// `null` clears `assignee` and `due`; an absent key leaves them alone.
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TaskPatch {
    #[serde(default)]
    pub base: Option<Value>,
    /// Only apply an explicitly reviewed patch if the caller still sees the same task and field definitions.
    #[serde(default)]
    pub reviewed_revision: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub column: Option<String>,
    #[serde(default)]
    pub workflow_revision: Option<String>,
    /// Position inside the target column (default: the end).
    #[serde(default)]
    pub index: Option<usize>,
    /// With `index`: the task it was put right under. While that one is in the column it says the place, not the number.
    #[serde(default)]
    pub above: Option<String>,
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
        let TaskPatch { base: _, reviewed_revision: _, title, notes, column, workflow_revision: _, index, above: _, assignee, assignee_label: _, due, milestone_id, labels, fields, force, risk, via: _, via_app: _ } = self;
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

fn task_answer(tx: &mut Tx<'_>, user: &User, t: &TaskRow) -> MiniResult<Value> {
    let sc = Scope::of_task(t);
    let cfg = boardcfg::load_board_config(tx, &sc.org_id, &sc.workspace_id, sc.project_id.as_deref())?;
    let count = tx.task_comment_count(&t.id)?;
    let mut names = Names::default();
    Ok(json!({"task": task_json(tx, user, &mut names, t, count, &cfg.fields)?}))
}

pub fn request_approval(tx: &mut Tx<'_>, user: &User, id: &str, input: ApprovalIn) -> MiniResult<Value> {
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
    task_answer(tx, user, &t)
}

/// Whether the org member may approve or reject the task's high-risk approval: an active org owner or admin, an org approver
/// with any seat in the task's workspace or project, or a non-guest who is the workspace's admin or the project's manager.
fn can_decide_approval(tx: &mut Tx<'_>, m: &OrgMember, t: &TaskRow) -> MiniResult<bool> {
    if m.status != MemberStatus::Active {
        return Ok(false);
    }
    if matches!(m.role, OrgRole::Owner | OrgRole::Admin) {
        return Ok(true);
    }
    if m.role == OrgRole::Guest {
        return Ok(false);
    }
    let workspace = tx.scope_member_role(MemberScope::Workspace, &t.workspace_id, &m.user_id)?;
    let project = t.project_id.as_deref().map(|p| tx.scope_member_role(MemberScope::Project, p, &m.user_id)).transpose()?.flatten();
    if m.role == OrgRole::Approver {
        return Ok(workspace.is_some() || project.is_some());
    }
    Ok(workspace.as_deref() == Some(WsRole::Admin.as_str()) || project.as_deref() == Some(ProjectRole::Manager.as_str()))
}

/// Whether `user` may decide the task's high-risk approval now.
pub(crate) fn can_decide(tx: &mut Tx<'_>, user: &User, t: &TaskRow) -> MiniResult<bool> {
    match tx.org_member(&t.org_id, &user.id)? {
        Some(m) => can_decide_approval(tx, &m, t),
        None => Ok(false),
    }
}

pub fn decide_approval(tx: &mut Tx<'_>, user: &User, id: &str, input: ApprovalIn) -> MiniResult<Value> {
    let mut t = find_task(tx, id)?;
    if clean_via(input.via.as_deref())?.is_some() {
        return Err(MiniError::forbidden("A person decides an approval; an agent or app writing for them cannot."));
    }
    if !can_decide(tx, user, &t)? {
        // Outside the organisation nobody learns that the task is there. In it, whoever was asked is told who decides.
        if !perm::can(tx, user, Perm::ReadOrg, &Target::Org(t.org_id.clone()))? {
            return Err(MiniError::not_found("Task not found."));
        }
        return Err(MiniError::forbidden("Only an organisation owner, admin or approver, workspace admin, or project manager can decide task approval."));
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
    task_answer(tx, user, &t)
}

pub fn reject_approval(tx: &mut Tx<'_>, user: &User, id: &str, mut input: ApprovalIn) -> MiniResult<Value> {
    input.decision = Some("rejected".into());
    decide_approval(tx, user, id, input)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveIn {
    pub column: String,
    #[serde(default)]
    pub workflow_revision: Option<String>,
    /// Optional task revision from the reviewer's detail read. This complements the board workflow revision.
    #[serde(default)]
    pub reviewed_revision: Option<String>,
    #[serde(default)]
    pub index: Option<usize>,
    /// The task it was put right under, as on a patch.
    #[serde(default)]
    pub above: Option<String>,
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
    /// `{columns}` as the sender saw them ([`crate::service::still_as_shown`]).
    #[serde(default)]
    pub base: Option<Value>,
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
    /// "My tasks" only: page the result, newest first, `limit` tasks a page (at most [`MAX_TASK_PAGE`]). Without
    /// `limit` and `cursor` the whole result comes back in one piece, as it always has.
    pub limit: Option<usize>,
    /// "My tasks" only: the `nextCursor` of the previous page.
    pub cursor: Option<String>,
}

/// The largest page of "My tasks".
pub const MAX_TASK_PAGE: usize = 500;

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

fn resolve(tx: &mut Tx<'_>, s: &ScopeRef) -> MiniResult<Scope> {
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

fn require(tx: &mut Tx<'_>, user: &User, p: Perm, sc: &Scope) -> MiniResult<()> {
    perm::require(tx, user, p, &sc.target())
}

fn can_manage_workspace(tx: &mut Tx<'_>, user: &User, sc: &Scope) -> MiniResult<bool> {
    perm::can(
        tx,
        user,
        Perm::ManageWorkspace,
        &Target::Workspace(sc.workspace_id.clone()),
    )
}

/// Whether `user` runs this board: project managers, workspace admins and org owners/admins for a project board,
/// workspace and org admins for a workspace board. Governs the board's setup and the `force` override past blockers.
fn can_manage_board(tx: &mut Tx<'_>, user: &User, sc: &Scope) -> MiniResult<bool> {
    if sc.project_id.is_some() {
        perm::can(tx, user, Perm::ManageProject, &sc.target())
    } else {
        can_manage_workspace(tx, user, sc)
    }
}

fn find_task(tx: &mut Tx<'_>, id: &str) -> MiniResult<TaskRow> {
    tx.task_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Task not found."))
}

fn validate_milestone(
    tx: &mut Tx<'_>,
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
fn board_with_config(tx: &mut Tx<'_>, sc: &Scope) -> MiniResult<(Board, BoardConfig)> {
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

fn board_or_default(tx: &mut Tx<'_>, sc: &Scope) -> MiniResult<Board> {
    Ok(board_with_config(tx, sc)?.0)
}

/// The stored board, created on first use.
fn ensure_board(tx: &mut Tx<'_>, sc: &Scope) -> MiniResult<(Board, BoardConfig)> {
    let (b, cfg) = board_with_config(tx, sc)?;
    if tx.board_by_key(&sc.key)?.is_none() {
        tx.insert_board(&b)?;
    }
    Ok((b, cfg))
}

fn board_json(tx: &mut Tx<'_>, b: &Board, cfg: &BoardConfig) -> MiniResult<Value> {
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
        "reviewWorkflow": cfg.review_workflow,
        "exactReviewVersion": 1,
        "cardFields": cfg.card_fields,
        "template": cfg.template,
        "onboarded": cfg.onboarded,
        "sources": cfg.sources,
        "createdAt": b.created_at,
        "updatedAt": b.updated_at,
    }))
}

/// [`people`], as far as `user` may know them.
fn known_people(tx: &mut Tx<'_>, user: &User, sc: &Scope) -> MiniResult<Vec<Value>> {
    let mut all = people(tx, sc)?;
    if let Some(named) = named_here(tx, user, sc)? {
        all.retain(|p| p["id"].as_str().is_some_and(|id| named.contains(id)));
    }
    Ok(all)
}

/// Whom `user` may be told about by name on this board: `None` for everyone ([`crate::service::project_shares::named_people`]).
fn named_here(tx: &mut Tx<'_>, user: &User, sc: &Scope) -> MiniResult<Option<std::collections::HashSet<String>>> {
    match sc.project_id.as_deref().map(|id| tx.project_by_id(id)).transpose()?.flatten() {
        Some(project) => crate::service::project_shares::named_people(tx, user, &project),
        None => Ok(None),
    }
}

/// Active org members who can work on the board (the people tasks can be assigned to).
fn people(tx: &mut Tx<'_>, sc: &Scope) -> MiniResult<Vec<Value>> {
    let mut members = tx.org_members(&sc.org_id)?;
    members.retain(|(m, _)| m.status == MemberStatus::Active);
    let mut out: Vec<Value> = perm::members_who_can(tx, members, Perm::WriteTasks, &sc.target())?
        .into_iter()
        .map(|(m, u)| json!({"id": u.id, "name": u.name, "email": u.email, "role": m.role}))
        .collect();
    out.sort_by(|a, b| {
        a["name"]
            .as_str()
            .map(str::to_lowercase)
            .cmp(&b["name"].as_str().map(str::to_lowercase))
    });
    Ok(out)
}

pub fn get_board(
    tx: &mut Tx<'_>,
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
    let mut blockers = Blockers::load(tx, &rows)?;
    let mut tasks = Vec::with_capacity(rows.len());
    for t in &rows {
        tasks.push(task_json_in(
            tx,
            user,
            &mut names,
            t,
            counts.get(&t.id).copied().unwrap_or(0),
            &cfg.fields,
            Some(&mut blockers),
        )?);
    }
    let can_write = perm::can(tx, user, Perm::WriteTasks, &sc.target())?;
    let can_manage = can_manage_workspace(tx, user, &sc)?;
    let can_columns = can_manage_board(tx, user, &sc)?;
    let can_org = perm::can(tx, user, Perm::ManageOrg, &Target::Org(sc.org_id.clone()))?;
    let mut out = json!({
        "board": board_json(tx, &board, &cfg)?,
        "people": known_people(tx, user, &sc)?,
        // `columns` is "may change this board's setup" (columns and fields); `force` is "may move a card past its
        // unfinished blockers"; `levels` says where a template may be applied
        "can": {"write": can_write, "delete": can_write && can_manage, "columns": can_columns,
                // a deleted task is kept for a while: `GET …/board/deleted`, `POST /tasks/{id}/restore`
                "restore": can_write,
                "force": can_write && can_columns,
                "levels": {"org": can_org, "workspace": can_manage, "project": sc.project_id.is_some() && can_columns}},
    });
    // Moved in: `json!` copies what it is given, and this can be thousands of cards.
    out["tasks"] = Value::Array(tasks);
    Ok(out)
}

/// Replaces the board's columns (ids that already exist keep their tasks). Workspace admins for a workspace
/// board; project managers and workspace admins for a project board. The columns are saved at the board's own
/// level of the Team board setup (see [`crate::appconfig`]); `PUT …/apps/dev.mini.teamboard/config` does the same
/// for columns, fields and the rest.
pub fn put_columns(
    tx: &mut Tx<'_>,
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
    let wanted: Vec<Value> = input.columns.iter().map(|c| json!({"id": c.id.as_deref().unwrap_or_default(), "name": c.name.trim()})).collect();
    crate::service::still_as_shown(input.base.as_ref(), "the columns", [("columns", Some(json!(wanted)), json!(board.columns))])?;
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
    tx: &mut Tx<'_>,
    user: &User,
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
                user,
                sc,
                def,
                v.as_str().unwrap_or(""),
                current.get(&def.id).and_then(Value::as_str)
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

/// A person field holds a user id. Accepts an id, an email or a name of someone who can work on the board, as far as `user`
/// may know them, and whoever it holds now (`current`).
fn resolve_person(
    tx: &mut Tx<'_>,
    user: &User,
    sc: &Scope,
    def: &FieldDef,
    written: &str,
    current: Option<&str>,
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
        let named = current == Some(u.id.as_str()) || named_here(tx, user, sc)?.is_none_or(|ids| ids.contains(&u.id));
        if active && named && perm::can(tx, &u, Perm::WriteTasks, &sc.target())? {
            return Ok(u.id);
        }
        return Err(nobody());
    }
    let w = written.trim().to_lowercase();
    let mut found: Vec<String> = Vec::new();
    for p in known_people(tx, user, sc)? {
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

/// What the same request sent earlier made, by the caller's own key for it; that key with another request is refused.
fn sent_already(tx: &mut Tx<'_>, what: Sent, user: &User, key: &str, digest: &str) -> MiniResult<Option<String>> {
    match tx.sent_before(what, &user.id, key)? {
        Some((made, before)) if before == digest => Ok(Some(made)),
        Some(_) => Err(conflict("This clientId was already used for something else.").with_detail(json!({"code": "client_id_reused"}))),
        None => Ok(None),
    }
}

fn sent_digest(parts: &[&str]) -> String {
    crate::service::hash_token(&serde_json::to_string(parts).unwrap_or_default())
}

pub fn create_task(
    tx: &mut Tx<'_>,
    user: &User,
    scope: &ScopeRef,
    input: TaskIn,
) -> MiniResult<Value> {
    let sc = resolve(tx, scope)?;
    require(tx, user, Perm::WriteTasks, &sc)?;
    let title = clean_title(&input.title)?;
    let notes = clean_notes(input.notes.as_deref().unwrap_or(""))?;
    let client_id = clean_client_id(input.client_id)?;
    let digest = sent_digest(&[&sc.key, input.parent_id.as_deref().unwrap_or_default(), &title, &notes]);
    if let Some(key) = &client_id {
        if let Some(made) = sent_already(tx, Sent::Task, user, key, &digest)? {
            let t = find_task(tx, &made)?;
            return task_answer(tx, user, &t);
        }
    }
    let milestone_id = validate_milestone(tx, &sc, input.milestone_id)?;
    let (board, cfg) = ensure_board(tx, &sc)?;
    let column = match input.column.as_deref().filter(|c| !c.is_empty()) {
        Some(c) => valid_column(&board, c)?,
        None => board
            .columns
            .iter()
            .find(|c| cfg.review_workflow.as_ref().is_none_or(|r| r.done_column != c.id))
            .map(|c| c.id.clone())
            .ok_or_else(|| MiniError::internal("board without a starting column"))?,
    };
    if cfg.review_workflow.as_ref().is_some_and(|r| r.done_column == column) {
        return Err(review_error("review_required", "Create the task outside Done so it can be reviewed.", ErrorCode::Conflict));
    }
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
        user,
        &sc,
        &cfg.fields,
        &Map::new(),
        input.fields.unwrap_or_default(),
        true,
    )?;
    let (existing_count, position) = tx.board_task_stats(&board.id, &column)?;
    if existing_count >= MAX_TASKS_PER_BOARD {
        return Err(conflict(format!(
            "This board is full ({MAX_TASKS_PER_BOARD} tasks). Delete finished tasks first."
        )));
    }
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
    if let Some(key) = &client_id {
        tx.sent_now(Sent::Task, &user.id, key, &t.id, &digest)?;
    }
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

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkshopFollowUp {
    title: String,
    notes: String,
    assignee: String,
    due: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkshopPublicationIn {
    workshop_key: String,
    title: String,
    notes_before_tasks: String,
    notes_after_tasks: String,
    follow_ups: Vec<WorkshopFollowUp>,
}

fn valid_workshop_key(key: &str) -> bool {
    (12..=64).contains(&key.len()) && key.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}

fn saved_workshop_receipt(tx: &mut Tx<'_>, board: &str, stored: &str) -> MiniResult<Value> {
    let receipt: Value = serde_json::from_str(stored).map_err(|_| MiniError::internal("Could not read the workshop receipt."))?;
    let follow_ups = receipt["tasks"].as_array().ok_or_else(|| MiniError::internal("Workshop receipt has no tasks."))?;
    for row in follow_ups.iter().chain(std::iter::once(&receipt["decisionTask"])) {
        let id = row["id"].as_str().ok_or_else(|| MiniError::internal("Workshop receipt has no task ID."))?;
        if !tx.task_by_id(id)?.is_some_and(|t| t.board_id == board) {
            return Err(conflict("A published workshop task was removed. Portal did not recreate it.")
                .with_detail(json!({"code":"workshop_publication_tasks_changed"})));
        }
    }
    Ok(receipt)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorkshopReceiptQuery {
    digest: String,
}

/// Read the same facilitator's exact saved receipt. Never create a board or tasks in this lookup.
pub fn workshop_receipt(tx: &mut Tx<'_>, user: &User, scope: &ScopeRef, key: &str, q: WorkshopReceiptQuery) -> MiniResult<Value> {
    if !valid_workshop_key(key) || q.digest.len() != 64 ||
        !q.digest.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)) {
        return Err(MiniError::invalid("Use the exact reviewed workshop key and publication digest."));
    }
    let sc = resolve(tx, scope)?;
    require(tx, user, Perm::ReadTasks, &sc)?;
    let missing = || MiniError::not_found("No saved publication for this exact workshop.")
        .with_detail(json!({"code":"workshop_publication_missing"}));
    let board = tx.board_by_key(&sc.key)?.ok_or_else(missing)?;
    let (digest, stored) = tx.workshop_publication(&board.id, &user.id, key)?.ok_or_else(missing)?;
    if digest != q.digest {
        return Err(conflict("This workshop already has a different publication. Review the existing decision.")
            .with_detail(json!({"code":"workshop_publication_changed"})));
    }
    let receipt = saved_workshop_receipt(tx, &board.id, &stored)?;
    Ok(json!({"workshopKey":key,"digest":digest,"publication":receipt}))
}

/// Create one exact set of workshop records and its receipt inside the same board-write transaction.
pub fn publish_workshop(tx: &mut Tx<'_>, user: &User, scope: &ScopeRef, input: WorkshopPublicationIn) -> MiniResult<Value> {
    if !valid_workshop_key(&input.workshop_key) || !(1..=5).contains(&input.follow_ups.len()) {
        return Err(MiniError::invalid("Use a valid workshop key and one to five follow-up tasks."));
    }
    clean_title(&input.title)?;
    clean_notes(&input.notes_before_tasks)?;
    clean_notes(&input.notes_after_tasks)?;
    let sc = resolve(tx, scope)?;
    require(tx, user, Perm::WriteTasks, &sc)?;
    let (board, _) = ensure_board(tx, &sc)?;
    let exact = serde_json::to_string(&input).map_err(|_| MiniError::internal("Could not identify workshop publication."))?;
    let digest = crate::service::hash_token(&exact);
    if let Some((previous, stored)) = tx.workshop_publication(&board.id, &user.id, &input.workshop_key)? {
        if previous != digest {
            return Err(conflict("This workshop already has a different publication. Review the existing decision."));
        }
        let receipt = saved_workshop_receipt(tx, &board.id, &stored)?;
        return Ok(json!({"publication":receipt,"repeated":true}));
    }

    // Older Canvas versions wrote untracked tasks one by one. Do not duplicate a partial legacy publication.
    let legacy = format!("Workshop ref: wk{}", input.workshop_key);
    if tx.tasks_for_board(&board.id)?.iter().any(|t| t.created_by == user.id && t.labels.iter().any(|l| l == "Workshop") &&
        t.notes.lines().any(|line| line.strip_prefix(&legacy).is_some_and(|suffix|
            suffix == "d" || suffix.strip_prefix('f').is_some_and(|n| !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()))))) {
        return Err(conflict("An older Canvas publication already has tasks on this board. Review those tasks before publishing again."));
    }

    let mut rows = Vec::new();
    let mut lines = Vec::new();
    for follow_up in input.follow_ups {
        let owner = tx.user_by_id(&follow_up.assignee)?.ok_or_else(|| MiniError::invalid("Choose a current teammate for each follow-up."))?;
        let owner_address = Address::user(&owner.id).ok_or_else(|| MiniError::invalid("Invalid follow-up owner."))?;
        let result = create_task(tx, user, scope, TaskIn {
            title: follow_up.title, notes: Some(follow_up.notes), due: follow_up.due, assignee: Some(AssigneeIn::Address(owner_address)),
            labels: Some(vec!["Workshop".into()]), ..TaskIn::default()
        })?;
        let task = &result["task"];
        let id = task["id"].as_str().ok_or_else(|| MiniError::internal("Created workshop task has no ID."))?;
        let title = task["title"].as_str().ok_or_else(|| MiniError::internal("Created workshop task has no title."))?;
        let label = owner.name.split_whitespace().collect::<Vec<_>>().join(" ");
        lines.push(format!("- {title} - {label} (task {id})"));
        rows.push(json!({"id":id,"title":title,"assignee":{"id":owner.id,"name":owner.name}}));
    }
    let facilitator = Address::user(&user.id).ok_or_else(|| MiniError::internal("Invalid workshop author."))?;
    let notes = format!("{}\n{}\n{}", input.notes_before_tasks.trim_end(), lines.join("\n"), input.notes_after_tasks);
    let decision = create_task(tx, user, scope, TaskIn {
        title: input.title, notes: Some(notes), assignee: Some(AssigneeIn::Address(facilitator)),
        labels: Some(vec!["Decision".into(), "Workshop".into()]), ..TaskIn::default()
    })?;
    let task = &decision["task"];
    let id = task["id"].as_str().ok_or_else(|| MiniError::internal("Created decision has no task ID."))?;
    let title = task["title"].as_str().ok_or_else(|| MiniError::internal("Created decision has no title."))?;
    let receipt = json!({"decisionTask":{"id":id,"title":title,"assignee":{"id":user.id,"name":user.name}},"tasks":rows});
    tx.insert_workshop_publication(&board.id, &user.id, &input.workshop_key, &digest, &receipt.to_string())?;
    Ok(json!({"publication":receipt,"repeated":false}))
}

pub fn get_task(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let t = find_task(tx, id)?;
    let sc = Scope::of_task(&t);
    require(tx, user, Perm::ReadTasks, &sc)?;
    let cfg =
        boardcfg::load_board_config(tx, &sc.org_id, &sc.workspace_id, sc.project_id.as_deref())?;
    let comments = comments_json(tx, user, &t.id)?;
    let mut names = Names::default();
    let count = comments.len() as i64;
    let task = task_json(tx, user, &mut names, &t, count, &cfg.fields)?;
    let reference = crate::service::external_review::completion_reference(tx, user, sc.project_id.as_deref(), id)?;
    let binding = review_coverage::binding(tx, &t, cfg.review_workflow.as_ref())?;
    let reviewed_revision = task_review_revision(user, &task, &cfg.fields, reference.as_ref(), binding.as_ref());
    let mut response = json!({"task": task, "comments": comments, "reviewedRevision": reviewed_revision});
    if let Some(rule) = exact_project_review(&t, cfg.review_workflow.as_ref()) {
        let allowed = perm::can(tx, user, Perm::WriteTasks, &sc.target())?
            && may_close_review(tx, &sc, user, rule, binding.as_ref())?;
        response["completionAuthority"] = json!({"workflowRevision":rule.revision,"canComplete":allowed});
        let completion = completion_review_revision(
            user, &response["task"], &cfg.fields, reference.as_ref(), binding.as_ref(), rule,
        );
        if allowed && binding.is_none() {
            if let Some(plan) = assigned_plan_completion(tx, user, id, rule, &completion)? {
                response["assignedPlanCompletion"] = json!(plan);
            }
        }
        response["completionReviewedRevision"] = json!(completion);
    }
    if let Some(reference) = reference {
        response["completionReference"] = reference;
    }
    // Where it stands, as `GET /orgs/{org}/tasks` says it, for a screen that shows this one card and not its board (a
    // task put in a message). Beside the task, so a card read alone stays the card its board shows.
    let (board, _) = board_with_config(tx, &sc)?;
    let workspace = tx.workspace_by_id(&t.workspace_id)?.map(|w| w.name).unwrap_or_default();
    let project = match &t.project_id {
        Some(p) => Some(json!({"id": p, "name": tx.project_by_id(p)?.map(|x| x.name).unwrap_or_default()})),
        None => None,
    };
    response["standing"] = json!({
        "scope": {"workspace": {"id": t.workspace_id, "name": workspace}, "project": project},
        "columnName": column_name(&board, &t.column_id),
        "done": cfg.done_column() == Some(t.column_id.as_str()),
    });
    Ok(response)
}

/// The exact named-human assignment shown when an Agent draft was opened.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentPreflightIn {
    org_id: String,
    workspace_id: String,
    project_id: Option<String>,
    board_id: String,
    assignee_id: String,
    reviewed_revision: String,
}

/// Verify current access, ownership and review in one read snapshot. This neither starts work nor
/// transfers authority: a later task write must enforce ownership again in its own transaction.
pub fn assigned_agent_preflight(
    tx: &mut Tx<'_>, user: &User, id: &str, expected: &AssignedAgentPreflightIn,
) -> MiniResult<Value> {
    let task = find_task(tx, id)?;
    let scope = Scope::of_task(&task);
    require(tx, user, Perm::ReadTasks, &scope)?;
    if expected.reviewed_revision.len() != 64
        || !expected.reviewed_revision.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(MiniError::invalid("Provide the task revision shown in the Agent draft."));
    }
    if task.org_id != expected.org_id
        || task.workspace_id != expected.workspace_id
        || task.project_id != expected.project_id
        || task.board_id != expected.board_id
    {
        return Err(review_error(
            "assigned_task_scope_changed", "This is not the task scope reviewed in Agent.", ErrorCode::Conflict,
        ));
    }
    if expected.assignee_id != user.id
        || !matches!(&task.assignee, Some(Address::User { id, host: None }) if id == &user.id)
        || !tx.org_member(&scope.org_id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active)
    {
        return Err(review_error(
            "not_current_task_assignee", "Only the currently assigned teammate can start this task in Agent.", ErrorCode::Forbidden,
        ));
    }
    require(tx, user, Perm::WriteTasks, &scope)?;
    if task.risk == Risk::High && task.approval_status != "approved" {
        return Err(review_error(
            "assigned_task_approval_required", "Get approval for this task before starting it in Agent.", ErrorCode::Conflict,
        ));
    }
    let reviewed = get_task(tx, user, id)?;
    if reviewed["reviewedRevision"].as_str() != Some(expected.reviewed_revision.as_str()) {
        return Err(review_error(
            "reviewed_task_changed", "This task changed after the Agent draft opened. Review the current task before starting.", ErrorCode::Conflict,
        ));
    }
    Ok(json!({"verified": true}))
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedAgentAdmission {
    pub id: String,
    pub task_id: String,
    pub assignee_id: String,
    pub reviewed_revision: String,
    pub operation_id: String,
    pub intent_digest: String,
    pub recorded_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentStartIn {
    assignment: AssignedAgentPreflightIn,
    operation_id: String,
    intent_digest: String,
}

fn check_assignment_operation(operation: &str) -> MiniResult<()> {
    if !(16..=128).contains(&operation.len())
        || !operation.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(MiniError::invalid("Invalid Agent start operation ID."));
    }
    Ok(())
}

/// Run the exact preflight and record admission in the same write transaction. Only
/// the first response permits the caller to attempt dispatch. It does not prove dispatch.
pub fn start_assigned_agent(
    tx: &mut Tx<'_>, user: &User, id: &str, input: AssignedAgentStartIn,
) -> MiniResult<Value> {
    check_assignment_operation(&input.operation_id)?;
    if input.intent_digest.len() != 64 || !input.intent_digest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return Err(MiniError::invalid("Provide the digest of the exact Agent request you reviewed."));
    }
    assigned_agent_preflight(tx, user, id, &input.assignment)?;
    if let Some(previous) = tx.assigned_agent_admission(id, &user.id, &input.operation_id)? {
        if previous.reviewed_revision != input.assignment.reviewed_revision || previous.intent_digest != input.intent_digest {
            return Err(review_error(
                "agent_operation_changed", "This Agent operation already belongs to a different reviewed request.", ErrorCode::Conflict,
            ));
        }
        return Ok(json!({"admission": previous, "newAdmission": false}));
    }
    if tx.assigned_agent_review_admitted(id, &input.assignment.reviewed_revision)? {
        return Err(review_error(
            "assigned_task_already_admitted", "An Agent start was already recorded for this exact review. Check the prior attempt.", ErrorCode::Conflict,
        ));
    }
    let record = AssignedAgentAdmission {
        id: new_id("assign_run"), task_id: id.into(), assignee_id: user.id.clone(),
        reviewed_revision: input.assignment.reviewed_revision, operation_id: input.operation_id, intent_digest: input.intent_digest, recorded_at: now_ms(),
    };
    tx.insert_assigned_agent_admission(&record)?;
    audit(tx, &input.assignment.org_id, user, None, "task.assignedAgent.admit", "task", id,
        json!({"workspaceId":input.assignment.workspace_id,"projectId":input.assignment.project_id,"admissionId":record.id}))?;
    Ok(json!({"admission": record, "newAdmission": true}))
}

fn assigned_agent_receipt(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str,
) -> MiniResult<AssignedAgentAdmission> {
    check_assignment_operation(operation)?;
    let task = find_task(tx, id)?;
    let scope = Scope::of_task(&task);
    require(tx, user, Perm::ReadTasks, &scope)?;
    if !tx.org_member(&scope.org_id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active) {
        return Err(MiniError::not_found("No Agent start was found."));
    }
    tx.assigned_agent_admission(id, &user.id, operation)?
        .ok_or_else(|| MiniError::not_found("No Agent start was found."))
}

pub fn read_assigned_agent_admission(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str,
) -> MiniResult<Value> {
    let record = assigned_agent_receipt(tx, user, id, operation)?;
    // A historical receipt can confirm admission after reassignment, never authorize
    // another dispatch or prove that the original provider did work.
    Ok(json!({"admission": record, "newAdmission": false, "outcome": "unconfirmed"}))
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedAgentResult {
    pub id: String,
    pub admission_id: String,
    pub output: String,
    pub digest: String,
    pub saved_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentResultIn {
    assignment: AssignedAgentPreflightIn,
    admission_id: String,
    intent_digest: String,
    output: String,
}

/// Save one explicitly reviewed text plan without moving the card, notifying a teammate, or
/// asserting that a provider ran a tool. The assignment must still be current when it is saved.
pub fn save_assigned_agent_result(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, input: AssignedAgentResultIn,
) -> MiniResult<Value> {
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    if start.id != input.admission_id || start.intent_digest != input.intent_digest
        || start.reviewed_revision != input.assignment.reviewed_revision
    {
        return Err(review_error(
            "assigned_agent_result_binding_changed", "This plan does not match the recorded Agent start.", ErrorCode::Conflict,
        ));
    }
    assigned_agent_preflight(tx, user, id, &input.assignment)?;
    if input.output.trim().is_empty() || input.output.len() > 16_000
        || input.output.chars().any(|c| c.is_control() && !"\n\r\t".contains(c))
    {
        return Err(MiniError::invalid("Provide a non-empty text plan of at most 16,000 bytes."));
    }
    if !crate::redact::scan(&input.output).is_empty() {
        return Err(MiniError::invalid("Remove any credentials from the plan before saving it.")
            .with_detail(json!({"reason":"secret_detected"})));
    }
    if let Some(previous) = tx.assigned_agent_result(&start.id)? {
        if previous.output != input.output {
            return Err(review_error(
                "assigned_agent_result_already_saved", "A different plan is already saved for this start.", ErrorCode::Conflict,
            ));
        }
        return Ok(json!({"result": previous, "saved": false}));
    }
    let result = AssignedAgentResult {
        id: new_id("assign_result"), admission_id: start.id, digest: crate::service::hash_token(&input.output),
        output: input.output, saved_at: now_ms(),
    };
    tx.insert_assigned_agent_result(&result)?;
    // Private result: no shared task audit or event contains its content or advertises a draft.
    Ok(json!({"result": result, "saved": true}))
}

pub fn read_assigned_agent_result(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str,
) -> MiniResult<Value> {
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let result = tx.assigned_agent_result(&start.id)?
        .ok_or_else(|| MiniError::not_found("No private plan was saved for this start."))?;
    Ok(json!({"result": result}))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentReviewPreviewIn {
    assignment: AssignedAgentPreflightIn,
    admission_id: String,
    result_id: String,
    result_digest: String,
}

/// Produce the exact named reviewer/destination that the assignee can review before sharing.
/// Never exposes the private result to the reviewer, writes the card, or grants authority to publish.
pub fn preview_assigned_agent_review(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, input: &AssignedAgentReviewPreviewIn,
) -> MiniResult<Value> {
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    if start.id != input.admission_id || start.reviewed_revision != input.assignment.reviewed_revision {
        return Err(review_error(
            "assigned_agent_result_binding_changed", "This plan does not match the recorded Agent start.", ErrorCode::Conflict,
        ));
    }
    assigned_agent_preflight(tx, user, id, &input.assignment)?;
    let result = tx.assigned_agent_result(&start.id)?
        .filter(|r| r.id == input.result_id && r.digest == input.result_digest)
        .ok_or_else(|| review_error(
            "assigned_agent_result_changed", "Open the exact saved plan before preparing its review.", ErrorCode::Conflict,
        ))?;
    let task = find_task(tx, id)?;
    let scope = Scope::of_task(&task);
    let cfg = boardcfg::load_board_config(tx, &scope.org_id, &scope.workspace_id, scope.project_id.as_deref())?;
    let rule = cfg.review_workflow.as_ref().filter(|r| r.require_exact_review && scope.project_id.is_some())
        .ok_or_else(|| review_error(
            "assigned_agent_review_not_configured", "This project has no named exact review workflow.", ErrorCode::Conflict,
        ))?;
    if task.column_id == rule.review_column || task.column_id == rule.done_column {
        return Err(review_error(
            "assigned_agent_task_already_in_review", "This task is already in or past Review.", ErrorCode::Conflict,
        ));
    }
    if review_coverage::binding(tx, &task, Some(rule))?.is_some() {
        return Err(review_error(
            "assigned_agent_review_has_coverage", "This task has reviewer coverage history. Open it on Team Board.", ErrorCode::Conflict,
        ));
    }
    let reviewer = tx.user_by_id(&rule.reviewer_id)?
        .filter(|r| r.id != user.id)
        .ok_or_else(|| review_error(
            "assigned_agent_independent_reviewer_required", "This plan needs a different person as reviewer.", ErrorCode::Conflict,
        ))?;
    if !tx.org_member(&scope.org_id, &reviewer.id)?.is_some_and(|m| m.status == MemberStatus::Active)
        || !perm::can(tx, &reviewer, Perm::WriteTasks, &scope.target())? {
        return Err(review_error(
            "assigned_agent_reviewer_unavailable", "The named reviewer no longer has access to review this task.", ErrorCode::Conflict,
        ));
    }
    let (_, blocked, _) = dependency_details(tx, user, &task)?;
    if blocked {
        return Err(review_error(
            "assigned_agent_task_blocked", "Resolve the task's dependencies before sending it to Review.", ErrorCode::Conflict,
        ));
    }
    let column = cfg.columns.iter().find(|c| c.id == rule.review_column)
        .ok_or_else(|| MiniError::internal("Review column not found."))?;
    let preview = json!({
        "taskId": task.id, "taskTitle": task.title, "ownerId": user.id,
        "reviewedRevision": start.reviewed_revision, "admissionId": start.id, "resultId": result.id,
        "resultDigest": result.digest, "reviewer": {"id": reviewer.id, "name": reviewer.name},
        "workflowRevision": rule.revision, "reviewColumn": {"id": column.id,"name":column.name},
    });
    let digest = crate::service::hash_token(&json!(["assigned-agent-review-v1", scope.org_id, scope.workspace_id, scope.project_id, preview]).to_string());
    Ok(json!({"preview": preview, "previewDigest": digest}))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentReviewIn {
    review: AssignedAgentReviewPreviewIn,
    preview_digest: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedAgentReviewReceipt {
    pub admission_id: String,
    pub result_id: String,
    pub reviewer_id: String,
    pub workflow_revision: String,
    pub review_column: String,
    pub preview_digest: String,
    pub recorded_at: i64,
    #[serde(skip)]
    pub request_digest: String,
    #[serde(skip)]
    pub reviewed_task_revision: Option<String>,
}

/// Move the exact reviewed card and retain proof of the explicit publication in one write transaction.
/// A historical receipt records the original destination, not the card's current review status.
pub fn publish_assigned_agent_review(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, input: AssignedAgentReviewIn,
) -> MiniResult<Value> {
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let request_digest = crate::service::hash_token(&json!(["assigned-agent-review-confirm-v1", input]).to_string());
    if let Some(receipt) = tx.assigned_agent_review_receipt(&start.id)? {
        if receipt.request_digest != request_digest {
            return Err(review_error(
                "assigned_agent_review_already_published", "This plan was already sent using a different confirmation.", ErrorCode::Conflict,
            ));
        }
        return Ok(json!({"receipt": receipt, "reviewedTaskRevision": receipt.reviewed_task_revision}));
    }
    let preview = preview_assigned_agent_review(tx, user, id, operation, &input.review)?;
    if preview["previewDigest"].as_str() != Some(input.preview_digest.as_str()) {
        return Err(review_error(
            "assigned_agent_review_preview_changed", "The reviewer or destination changed. Open the latest preview before sending.", ErrorCode::Conflict,
        ));
    }
    let field = |v: &Value| v.as_str().map(str::to_owned).ok_or_else(|| MiniError::internal("Review preview missing destination."));
    let binding = &preview["preview"];
    let mut receipt = AssignedAgentReviewReceipt {
        admission_id: start.id,
        result_id: input.review.result_id,
        reviewer_id: field(&binding["reviewer"]["id"])?,
        workflow_revision: field(&binding["workflowRevision"])?,
        review_column: field(&binding["reviewColumn"]["id"])?,
        preview_digest: input.preview_digest,
        recorded_at: now_ms(),
        request_digest,
        reviewed_task_revision: None,
    };
    update_task(tx, user, id, TaskPatch {
        column: Some(receipt.review_column.clone()),
        workflow_revision: Some(receipt.workflow_revision.clone()),
        reviewed_revision: Some(start.reviewed_revision),
        ..Default::default()
    })?;
    let reviewer = tx.user_by_id(&receipt.reviewer_id)?
        .ok_or_else(|| MiniError::not_found("The named reviewer is no longer available."))?;
    let current = get_task(tx, &reviewer, id)?;
    receipt.reviewed_task_revision = Some(exact_assigned_plan_review_revision(
        &current, &receipt.workflow_revision, &receipt.review_column,
    ).ok_or_else(|| MiniError::internal("Could not bind the published plan to the reviewer's task view."))?.to_owned());
    tx.insert_assigned_agent_review_receipt(&receipt)?;
    Ok(json!({"receipt": receipt, "reviewedTaskRevision": receipt.reviewed_task_revision}))
}

pub fn read_assigned_agent_review_receipt(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str,
) -> MiniResult<Value> {
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let receipt = tx.assigned_agent_review_receipt(&start.id)?
        .ok_or_else(|| MiniError::not_found("No plan review was recorded for this start."))?;
    Ok(json!({"receipt": receipt, "reviewedTaskRevision": receipt.reviewed_task_revision}))
}

fn exact_assigned_plan_review_revision<'a>(view: &'a Value, workflow: &str, column: &str) -> Option<&'a str> {
    if view["completionAuthority"]["workflowRevision"].as_str() != Some(workflow)
        || view["completionAuthority"]["canComplete"].as_bool() != Some(true)
        || view["task"]["column"].as_str() != Some(column) {
        return None;
    }
    view["completionReviewedRevision"].as_str()
}

fn current_assigned_agent_plan_review(
    tx: &mut Tx<'_>, user: &User, id: &str,
) -> MiniResult<(AssignedAgentResult, String, String)> {
    let absent = || MiniError::not_found("No assigned Agent plan is available for your current review.");
    let task = find_task(tx, id)?;
    let scope = Scope::of_task(&task);
    require(tx, user, Perm::ReadTasks, &scope)?;
    let cfg = boardcfg::load_board_config(tx, &scope.org_id, &scope.workspace_id, scope.project_id.as_deref())?;
    let rule = exact_project_review(&task, cfg.review_workflow.as_ref())
        .filter(|rule| rule.reviewer_id == user.id).ok_or_else(absent)?;
    if review_coverage::binding(tx, &task, Some(rule))?.is_some() {
        return Err(absent());
    }
    let current = get_task(tx, user, id)?;
    let revision = exact_assigned_plan_review_revision(&current, &rule.revision, &rule.review_column).ok_or_else(absent)?;
    let result = tx.assigned_agent_plan_for_review(id, &user.id, &rule.revision, revision)?.ok_or_else(absent)?;
    Ok((result, rule.revision.clone(), revision.to_owned()))
}

/// The published text is available to the original named reviewer only while the exact task is still in their Review.
pub fn read_assigned_agent_plan_for_review(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let (result, workflow, revision) = current_assigned_agent_plan_review(tx, user, id)?;
    Ok(json!({
        "plan": {"id":result.id, "digest":result.digest, "output":result.output},
        "taskId": id, "workflowRevision": workflow, "reviewedRevision": revision, "supportsChangeRequests": true,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentPlanSignoffIn {
    plan_digest: String,
    workflow_revision: String,
    reviewed_revision: String,
    acknowledgment: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedAgentPlanSignoff {
    pub task_id: String,
    pub result_id: String,
    pub reviewer_id: String,
    pub plan_digest: String,
    pub workflow_revision: String,
    pub reviewed_revision: String,
    pub recorded_at: i64,
}

fn check_assigned_plan_receipt_access(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<()> {
    let task = find_task(tx, id)?;
    let scope = Scope::of_task(&task);
    require(tx, user, Perm::ReadTasks, &scope)?;
    if !tx.org_member(&scope.org_id, &user.id)?.is_some_and(|member| member.status == MemberStatus::Active) {
        return Err(MiniError::not_found("No sign-off is available for your review."));
    }
    Ok(())
}

fn signoff_receipt(receipt: AssignedAgentPlanSignoff) -> Value {
    json!({"kind":"text-plan-only", "receipt":receipt})
}

pub fn read_assigned_plan_signoff(tx: &mut Tx<'_>, user: &User, id: &str, result: &str) -> MiniResult<Value> {
    check_assigned_plan_receipt_access(tx, user, id)?;
    let receipt = tx.assigned_agent_plan_signoff(id, result, &user.id)?
        .ok_or_else(|| MiniError::not_found("No sign-off is available for your review."))?;
    Ok(signoff_receipt(receipt))
}

/// Explicitly accept only a proposed text plan. Never attest work, change the card or satisfy Done.
pub fn sign_off_assigned_plan(
    tx: &mut Tx<'_>, user: &User, id: &str, result: &str, input: AssignedAgentPlanSignoffIn,
) -> MiniResult<Value> {
    if input.acknowledgment != "text-plan-only" {
        return Err(MiniError::invalid("Confirm that you are signing off on the text plan only."));
    }
    check_assigned_plan_receipt_access(tx, user, id)?;
    let changed = || review_error(
        "assigned_agent_signoff_changed", "Open the current plan and task review before signing off.", ErrorCode::Conflict,
    );
    if let Some(receipt) = tx.assigned_agent_plan_signoff(id, result, &user.id)? {
        if receipt.plan_digest != input.plan_digest || receipt.workflow_revision != input.workflow_revision
            || receipt.reviewed_revision != input.reviewed_revision {
            return Err(changed());
        }
        return Ok(signoff_receipt(receipt));
    }
    let (current, workflow, revision) = current_assigned_agent_plan_review(tx, user, id)?;
    if current.id != result || current.digest != input.plan_digest || workflow != input.workflow_revision
        || revision != input.reviewed_revision {
        return Err(changed());
    }
    let receipt = AssignedAgentPlanSignoff {
        task_id: id.to_owned(), result_id: current.id, reviewer_id: user.id.clone(), plan_digest: current.digest,
        workflow_revision: workflow, reviewed_revision: revision, recorded_at: now_ms(),
    };
    if !tx.insert_assigned_agent_plan_signoff(&receipt.result_id, receipt.recorded_at)? {
        return Err(assigned_plan_already_decided("Changes were already requested for this exact plan."));
    }
    Ok(signoff_receipt(receipt))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentPlanChangesIn {
    plan_digest: String,
    workflow_revision: String,
    reviewed_revision: String,
    feedback: String,
    acknowledgment: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedAgentPlanChanges {
    pub task_id: String,
    pub result_id: String,
    pub reviewer_id: String,
    pub plan_digest: String,
    pub workflow_revision: String,
    pub reviewed_revision: String,
    pub recorded_at: i64,
    pub feedback: String,
}

fn assigned_plan_already_decided(message: &str) -> MiniError {
    review_error("assigned_agent_plan_already_decided", message, ErrorCode::Conflict)
}

fn changes_receipt(receipt: AssignedAgentPlanChanges) -> Value {
    json!({"kind":"text-plan-changes-requested", "receipt":receipt})
}

pub fn read_assigned_plan_changes(tx: &mut Tx<'_>, user: &User, id: &str, result: &str) -> MiniResult<Value> {
    check_assigned_plan_receipt_access(tx, user, id)?;
    let receipt = tx.assigned_agent_plan_changes(id, result, &user.id)?
        .ok_or_else(|| MiniError::not_found("No change request is available for this plan."))?;
    Ok(changes_receipt(receipt))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentRevisionPreviewIn {
    result_id: String,
    plan_digest: String,
    workflow_revision: String,
    reviewed_revision: String,
    feedback_recorded_at: i64,
    replacement_digest: String,
}

/// Review one human-prepared revision without publishing or allocating a second Agent admission.
pub fn preview_assigned_plan_revision(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, input: &AssignedAgentRevisionPreviewIn,
) -> MiniResult<Value> {
    if input.replacement_digest.len() != 64 ||
        !input.replacement_digest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) ||
        input.replacement_digest == input.plan_digest {
        return Err(MiniError::invalid("Provide the digest of a different text plan."));
    }
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let task = find_task(tx, id)?;
    let scope = Scope::of_task(&task);
    require(tx, user, Perm::WriteTasks, &scope)?;
    if !matches!(&task.assignee, Some(Address::User { id, host: None }) if id == &user.id)
        || (task.risk == Risk::High && task.approval_status != "approved") {
        return Err(review_error("assigned_agent_revision_owner_changed",
            "Only the current approved assignee can prepare this plan revision.", ErrorCode::Conflict));
    }
    let changed = || review_error("assigned_agent_revision_review_changed",
        "Open the exact original plan and feedback before preparing a revision.", ErrorCode::Conflict);
    let result = tx.assigned_agent_result(&start.id)?
        .filter(|r| r.id == input.result_id && r.digest == input.plan_digest).ok_or_else(changed)?;
    let review = tx.assigned_agent_review_receipt(&start.id)?
        .filter(|r| r.result_id == result.id && r.workflow_revision == input.workflow_revision &&
            r.reviewed_task_revision.as_deref() == Some(&input.reviewed_revision)).ok_or_else(changed)?;
    let feedback = tx.assigned_agent_plan_changes(id, &result.id, &user.id)?
        .filter(|r| r.reviewer_id == review.reviewer_id && r.plan_digest == result.digest &&
            r.workflow_revision == input.workflow_revision && r.reviewed_revision == input.reviewed_revision &&
            r.recorded_at == input.feedback_recorded_at).ok_or_else(changed)?;
    let reviewer = tx.user_by_id(&review.reviewer_id)?
        .filter(|r| r.id != user.id).ok_or_else(changed)?;
    if !tx.org_member(&scope.org_id, &reviewer.id)?.is_some_and(|m| m.status == MemberStatus::Active) {
        return Err(changed());
    }
    let (current, workflow, revision) = current_assigned_agent_plan_review(tx, &reviewer, id)
        .map_err(|error| if error.code == ErrorCode::NotFound || error.code == ErrorCode::Forbidden { changed() } else { error })?;
    if current.id != result.id || current.digest != result.digest || workflow != input.workflow_revision ||
        revision != input.reviewed_revision { return Err(changed()); }
    let (_, blocked, _) = dependency_details(tx, user, &task)?;
    if blocked { return Err(review_error("assigned_agent_task_blocked",
        "Resolve this task's dependencies before preparing a revised plan.", ErrorCode::Conflict)); }
    let preview = json!({
        "taskId":id, "taskTitle":task.title, "ownerId":user.id, "admissionId":start.id,
        "originalResultId":result.id, "originalPlanDigest":result.digest,
        "workflowRevision":workflow, "reviewedRevision":revision, "feedbackRecordedAt":feedback.recorded_at,
        "reviewer":{"id":reviewer.id,"name":reviewer.name}, "reviewColumn":review.review_column,
        "replacementDigest":input.replacement_digest,
    });
    let digest = crate::service::hash_token(&json!([
        "assigned-agent-revision-preview-v1",scope.org_id,scope.workspace_id,scope.project_id,
        task.board_id,review.preview_digest,crate::service::hash_token(&feedback.feedback),preview,
    ]).to_string());
    Ok(json!({"preview":preview, "previewDigest":digest}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentRevisionSaveIn {
    review: AssignedAgentRevisionPreviewIn,
    preview_digest: String,
    output: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedAgentRevisionDraft {
    pub id: String,
    pub admission_id: String,
    pub original_result_id: String,
    pub digest: String,
    pub preview_digest: String,
    pub saved_at: i64,
    #[serde(skip)]
    pub output: String,
}

fn revision_draft_reply(draft: AssignedAgentRevisionDraft) -> Value {
    json!({"receipt":draft, "draft":{"output":draft.output}})
}

pub fn read_assigned_plan_revision(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str,
) -> MiniResult<Value> {
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let draft = tx.assigned_agent_revision_draft(&start.id)?
        .ok_or_else(|| MiniError::not_found("No private revision is saved for this Agent plan."))?;
    Ok(revision_draft_reply(draft))
}

pub fn save_assigned_plan_revision(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, input: AssignedAgentRevisionSaveIn,
) -> MiniResult<Value> {
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let conflict = || review_error("assigned_agent_revision_already_saved",
        "A different revision is already saved for this plan. Check its receipt.", ErrorCode::Conflict);
    if input.output.trim().is_empty() || input.output.len() > 16_000 ||
        input.output.chars().any(|c| c.is_control() && !"\n\r\t".contains(c)) {
        return Err(MiniError::invalid("Provide a non-empty text plan of at most 16,000 bytes."));
    }
    if !crate::redact::scan(&input.output).is_empty() {
        return Err(MiniError::invalid("Remove any credentials from the plan before saving it.")
            .with_detail(json!({"reason":"secret_detected"})));
    }
    let digest = crate::service::hash_token(&input.output);
    let changed = || review_error("assigned_agent_revision_preview_changed",
        "Preview the exact revision and feedback again before saving.", ErrorCode::Conflict);
    if digest != input.review.replacement_digest { return Err(changed()); }
    if let Some(existing) = tx.assigned_agent_revision_draft(&start.id)? {
        if existing.output == input.output && existing.digest == digest &&
            existing.original_result_id == input.review.result_id && existing.preview_digest == input.preview_digest {
            // A receipt from an earlier attempt is historical proof, not new authorization.
            let original = tx.assigned_agent_result(&start.id)?.ok_or_else(changed)?;
            let feedback = tx.assigned_agent_plan_changes(id, &original.id, &user.id)?.ok_or_else(changed)?;
            if original.digest != input.review.plan_digest || feedback.recorded_at != input.review.feedback_recorded_at ||
                feedback.reviewed_revision != input.review.reviewed_revision ||
                feedback.workflow_revision != input.review.workflow_revision { return Err(changed()); }
            return Ok(revision_draft_reply(existing));
        }
        return Err(conflict());
    }
    let preview = preview_assigned_plan_revision(tx, user, id, operation, &input.review)?;
    if preview["previewDigest"].as_str() != Some(&input.preview_digest) { return Err(changed()); }
    let draft = AssignedAgentRevisionDraft {
        id:new_id("assign_revision"), admission_id:start.id, original_result_id:input.review.result_id,
        digest, preview_digest:input.preview_digest, saved_at:now_ms(), output:input.output,
    };
    if !tx.insert_assigned_agent_revision_draft(&draft)? { return Err(conflict()); }
    Ok(revision_draft_reply(draft))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentRevisionPublishIn {
    review: AssignedAgentRevisionPreviewIn,
    draft_id: String,
    preview_digest: String,
    acknowledgment: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedAgentRevisionPublication {
    pub task_id: String,
    pub draft_id: String,
    pub original_result_id: String,
    pub digest: String,
    pub reviewer_id: String,
    pub workflow_revision: String,
    pub reviewed_revision: String,
    pub published_at: i64,
    #[serde(skip)]
    pub request_digest: String,
}

fn revision_publication_reply(receipt: AssignedAgentRevisionPublication) -> Value {
    json!({"kind":"text-plan-revision-published", "receipt":receipt})
}

pub fn read_assigned_revision_publication(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str,
) -> MiniResult<Value> {
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let draft = tx.assigned_agent_revision_draft(&start.id)?
        .ok_or_else(|| MiniError::not_found("No publication was recorded for this revised plan."))?;
    let receipt = tx.assigned_agent_revision_publication(&draft.id)?
        .ok_or_else(|| MiniError::not_found("No publication was recorded for this revised plan."))?;
    Ok(revision_publication_reply(receipt))
}

pub(crate) struct AssignedPlanInboxChange {
    pub org: String,
    pub project: String,
    pub author: String,
    pub reviewer: String,
}

fn assigned_plan_inbox_change(task: &TaskRow, reviewer: &str) -> Option<AssignedPlanInboxChange> {
    let Some(Address::User { id:author, host:None }) = &task.assignee else { return None; };
    let project = task.project_id.clone()?;
    if author == reviewer { return None; }
    Some(AssignedPlanInboxChange {
        org:task.org_id.clone(), project, author:author.clone(), reviewer:reviewer.to_owned(),
    })
}

pub(crate) fn publish_assigned_revision(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, input: AssignedAgentRevisionPublishIn,
) -> MiniResult<(Value, Option<AssignedPlanInboxChange>)> {
    if input.acknowledgment != "publish-text-revision-only" {
        return Err(MiniError::invalid("Explicitly confirm sharing this exact text revision for review."));
    }
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let changed = || review_error("assigned_agent_revision_publication_changed",
        "Open the exact saved revision and recheck the original review before publishing.", ErrorCode::Conflict);
    let draft = tx.assigned_agent_revision_draft(&start.id)?
        .filter(|d| d.id == input.draft_id && d.preview_digest == input.preview_digest &&
            d.digest == input.review.replacement_digest && d.original_result_id == input.review.result_id)
        .ok_or_else(changed)?;
    let request_digest = crate::service::hash_token(&serde_json::to_string(&input)
        .map_err(|_| MiniError::internal("Could not bind the revised plan publication."))?);
    if let Some(existing) = tx.assigned_agent_revision_publication(&draft.id)? {
        if existing.request_digest != request_digest { return Err(changed()); }
        return Ok((revision_publication_reply(existing), None));
    }
    let preview = preview_assigned_plan_revision(tx, user, id, operation, &input.review)?;
    if preview["previewDigest"].as_str() != Some(&draft.preview_digest) { return Err(changed()); }
    let reviewer_id = preview["preview"]["reviewer"]["id"].as_str().ok_or_else(changed)?.to_owned();
    let receipt = AssignedAgentRevisionPublication {
        task_id:id.to_owned(), draft_id:draft.id, original_result_id:draft.original_result_id, digest:draft.digest,
        reviewer_id, workflow_revision:input.review.workflow_revision, reviewed_revision:input.review.reviewed_revision,
        published_at:now_ms(), request_digest,
    };
    if !tx.insert_assigned_agent_revision_publication(&receipt)? { return Err(changed()); }
    let task = find_task(tx, id)?;
    tx.notification_put(&task.org_id, NotificationAbout::AssignedPlanRevisionReady { task:id, original:&receipt.original_result_id },
        &receipt.reviewer_id, &user.id, "")?;
    let change = assigned_plan_inbox_change(&task, &receipt.reviewer_id);
    Ok((revision_publication_reply(receipt), change))
}

fn current_published_assigned_revision(
    tx: &mut Tx<'_>, user: &User, id: &str, original: &str,
) -> MiniResult<(AssignedAgentRevisionDraft, AssignedAgentRevisionPublication)> {
    check_assigned_plan_receipt_access(tx, user, id)?;
    let absent = || MiniError::not_found("No revised plan is available in this exact review.");
    let (result,workflow,revision) = current_assigned_agent_plan_review(tx, user, id)?;
    if result.id != original { return Err(absent()); }
    let draft = tx.assigned_agent_revision_draft(&result.admission_id)?
        .filter(|d| d.original_result_id == result.id).ok_or_else(absent)?;
    let receipt = tx.assigned_agent_revision_publication(&draft.id)?
        .filter(|r| r.task_id == id && r.original_result_id == original && r.digest == draft.digest &&
            r.reviewer_id == user.id && r.workflow_revision == workflow && r.reviewed_revision == revision)
        .ok_or_else(absent)?;
    Ok((draft,receipt))
}

/// Exact published revision, only while the named reviewer still has an outstanding decision.
pub(crate) fn pending_assigned_plan_revision(
    tx: &mut Tx<'_>, user: &User, id: &str, original: &str,
) -> MiniResult<Option<AssignedAgentRevisionDraft>> {
    let (draft, _) = match current_published_assigned_revision(tx, user, id, original) {
        Ok(value) => value,
        Err(e) if matches!(e.code, ErrorCode::NotFound | ErrorCode::Forbidden) => return Ok(None),
        Err(e) => return Err(e),
    };
    if tx.assigned_agent_revision_decision(id, original, &draft.id, &user.id)?.is_some() {
        return Ok(None);
    }
    Ok(Some(draft))
}

/// The current author can read their exact revision outcome without assuming the reviewer role.
pub(crate) fn assigned_plan_revision_outcome(
    tx: &mut Tx<'_>, user: &User, task: &TaskRow, original: &str,
) -> MiniResult<Option<AssignedAgentRevisionDecision>> {
    if !matches!(&task.assignee, Some(Address::User { id, host: None }) if id == &user.id) ||
        !tx.org_member(&task.org_id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active) ||
        !perm::can(tx, user, Perm::ReadTasks, &Scope::of_task(task).target())? {
        return Ok(None);
    }
    let Some(changes) = tx.assigned_agent_plan_changes(&task.id, original, &user.id)? else { return Ok(None); };
    let Some(reviewer) = tx.user_by_id(&changes.reviewer_id)?.filter(|r| r.id != user.id) else { return Ok(None); };
    let (draft, publication) = match current_published_assigned_revision(tx, &reviewer, &task.id, original) {
        Ok(value) => value,
        Err(e) if matches!(e.code, ErrorCode::NotFound | ErrorCode::Forbidden) => return Ok(None),
        Err(e) => return Err(e),
    };
    Ok(tx.assigned_agent_revision_decision(&task.id, original, &draft.id, &user.id)?.filter(|d|
        d.plan_digest == publication.digest && d.reviewer_id == changes.reviewer_id &&
        d.workflow_revision == publication.workflow_revision && d.reviewed_revision == publication.reviewed_revision))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedPlanSuccessorPreviewIn {
    original_result_id: String,
    parent_id: String,
    parent_digest: String,
    workflow_revision: String,
    reviewed_revision: String,
    decision_recorded_at: i64,
    replacement_digest: String,
}

/// Preview a human revision against the exact published parent whose named reviewer requested changes.
pub fn preview_assigned_plan_successor(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, input: &AssignedPlanSuccessorPreviewIn,
) -> MiniResult<Value> {
    if input.replacement_digest.len() != 64 ||
        !input.replacement_digest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) ||
        input.replacement_digest == input.parent_digest {
        return Err(MiniError::invalid("Provide a digest for text different from the reviewed parent plan."));
    }
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let task = find_task(tx, id)?;
    let scope = Scope::of_task(&task);
    require(tx, user, Perm::WriteTasks, &scope)?;
    if !matches!(&task.assignee, Some(Address::User { id, host: None }) if id == &user.id) ||
        (task.risk == Risk::High && task.approval_status != "approved") {
        return Err(review_error("assigned_agent_successor_owner_changed",
            "Only the current approved assignee can prepare another plan revision.", ErrorCode::Conflict));
    }
    let changed = || review_error("assigned_agent_successor_review_changed",
        "Open the exact published plan and its current request for changes before preparing another revision.", ErrorCode::Conflict);
    let original = tx.assigned_agent_result(&start.id)?.filter(|r| r.id == input.original_result_id).ok_or_else(changed)?;
    let outcome = assigned_plan_revision_outcome(tx, user, &task, &original.id)?.filter(|d|
        d.decision == "changes-requested" && d.feedback.is_some() && d.draft_id == input.parent_id &&
        d.plan_digest == input.parent_digest && d.workflow_revision == input.workflow_revision &&
        d.reviewed_revision == input.reviewed_revision && d.recorded_at == input.decision_recorded_at
    ).ok_or_else(changed)?;
    let (_, blocked, _) = dependency_details(tx, user, &task)?;
    if blocked {
        return Err(review_error("assigned_agent_task_blocked",
            "Resolve this task's dependencies before preparing a revised plan.", ErrorCode::Conflict));
    }
    let reviewer = tx.user_by_id(&outcome.reviewer_id)?.ok_or_else(changed)?;
    let preview = json!({
        "taskId":task.id, "ownerId":user.id, "admissionId":start.id, "originalResultId":original.id,
        "version":3, "parentVersion":2, "parentId":outcome.draft_id, "parentDigest":outcome.plan_digest,
        "workflowRevision":outcome.workflow_revision, "reviewedRevision":outcome.reviewed_revision,
        "decisionRecordedAt":outcome.recorded_at, "reviewer":{"id":reviewer.id,"name":reviewer.name},
        "replacementDigest":input.replacement_digest,
    });
    let digest = crate::service::hash_token(&json!([
        "assigned-agent-successor-preview-v1",scope.org_id,scope.workspace_id,scope.project_id,task.board_id,preview,
    ]).to_string());
    Ok(json!({"kind":"assigned-plan-successor-preview","preview":preview,"previewDigest":digest}))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedPlanSuccessorDraft {
    pub id: String,
    pub admission_id: String,
    pub original_result_id: String,
    pub parent_id: String,
    #[serde(skip)]
    pub output: String,
    pub digest: String,
    pub preview_digest: String,
    #[serde(skip)]
    pub request_digest: String,
    pub saved_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedPlanSuccessorSaveIn {
    review: AssignedPlanSuccessorPreviewIn,
    preview_digest: String,
    output: String,
    acknowledgment: String,
}

fn successor_draft_reply(draft: AssignedPlanSuccessorDraft) -> Value {
    json!({"kind":"assigned-plan-successor-draft","version":3,"receipt":draft,"draft":{"output":draft.output}})
}

pub fn read_assigned_plan_successor_draft(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, parent: &str,
) -> MiniResult<Value> {
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let draft = tx.assigned_plan_successor_draft(&start.id, parent)?
        .ok_or_else(|| MiniError::not_found("No private successor is saved for this parent plan."))?;
    Ok(successor_draft_reply(draft))
}

pub fn save_assigned_plan_successor_draft(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, parent: &str, input: AssignedPlanSuccessorSaveIn,
) -> MiniResult<Value> {
    if input.acknowledgment != "save-private-successor-only" || input.review.parent_id != parent {
        return Err(MiniError::invalid("Confirm a private save against this exact parent plan."));
    }
    if input.output.trim().is_empty() || input.output.len() > 16_000 ||
        input.output.chars().any(|c| c.is_control() && !"\n\r\t".contains(c)) {
        return Err(MiniError::invalid("Provide a non-empty text plan of at most 16,000 bytes."));
    }
    if !crate::redact::scan(&input.output).is_empty() {
        return Err(MiniError::invalid("Remove any credentials from the plan before saving it.")
            .with_detail(json!({"reason":"secret_detected"})));
    }
    let digest = crate::service::hash_token(&input.output);
    let changed = || review_error("assigned_agent_successor_preview_changed",
        "Preview the exact new text and parent review before saving.", ErrorCode::Conflict);
    if digest != input.review.replacement_digest { return Err(changed()); }
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let preview = preview_assigned_plan_successor(tx, user, id, operation, &input.review)?;
    if preview["previewDigest"].as_str() != Some(&input.preview_digest) { return Err(changed()); }
    let request_digest = crate::service::hash_token(&json!(["assigned-plan-successor-save-v1",input.review,input.preview_digest]).to_string());
    let conflict = || review_error("assigned_agent_successor_already_saved",
        "Another private draft is already saved for this exact parent. Check its receipt.", ErrorCode::Conflict);
    if let Some(saved) = tx.assigned_plan_successor_draft(&start.id, parent)? {
        if saved.request_digest != request_digest || saved.digest != digest || saved.output != input.output {
            return Err(conflict());
        }
        return Ok(successor_draft_reply(saved));
    }
    let draft = AssignedPlanSuccessorDraft {
        id:new_id("assign_successor"), admission_id:start.id, original_result_id:input.review.original_result_id,
        parent_id:input.review.parent_id, output:input.output, digest, preview_digest:input.preview_digest,
        request_digest, saved_at:now_ms(),
    };
    if !tx.insert_assigned_plan_successor_draft(&draft)? { return Err(conflict()); }
    Ok(successor_draft_reply(draft))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedPlanSuccessorPublication {
    pub task_id: String,
    pub original_result_id: String,
    pub parent_id: String,
    pub draft_id: String,
    pub digest: String,
    pub reviewer_id: String,
    pub workflow_revision: String,
    pub reviewed_revision: String,
    pub published_at: i64,
    #[serde(skip)]
    pub request_digest: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedPlanSuccessorPublishIn {
    review: AssignedPlanSuccessorPreviewIn,
    draft_id: String,
    preview_digest: String,
    acknowledgment: String,
}

fn successor_publication_reply(receipt: AssignedPlanSuccessorPublication) -> Value {
    json!({"kind":"assigned-plan-successor-published","version":3,"receipt":receipt})
}

pub fn read_assigned_plan_successor_publication(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, parent: &str,
) -> MiniResult<Value> {
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let absent = || MiniError::not_found("No private publication receipt is available for this parent.");
    let draft = tx.assigned_plan_successor_draft(&start.id, parent)?.ok_or_else(absent)?;
    let receipt = tx.assigned_plan_successor_publication(&draft.id)?.ok_or_else(absent)?;
    Ok(successor_publication_reply(receipt))
}

pub(crate) fn publish_assigned_plan_successor(
    tx: &mut Tx<'_>, user: &User, id: &str, operation: &str, parent: &str, input: AssignedPlanSuccessorPublishIn,
) -> MiniResult<(Value, Option<AssignedPlanInboxChange>)> {
    if input.acknowledgment != "publish-text-successor-only" || input.review.parent_id != parent {
        return Err(MiniError::invalid("Confirm sharing the exact successor text for this parent review."));
    }
    let start = assigned_agent_receipt(tx, user, id, operation)?;
    let changed = || review_error("assigned_agent_successor_publication_changed",
        "Open the exact saved successor and confirm the current review before sharing it.", ErrorCode::Conflict);
    let draft = tx.assigned_plan_successor_draft(&start.id, parent)?.filter(|d|
        d.id == input.draft_id && d.original_result_id == input.review.original_result_id &&
        d.digest == input.review.replacement_digest && d.preview_digest == input.preview_digest
    ).ok_or_else(changed)?;
    let request_digest = crate::service::hash_token(&json!(["assigned-agent-successor-publication-v1",input]).to_string());
    if let Some(saved) = tx.assigned_plan_successor_publication(&draft.id)? {
        if saved.request_digest != request_digest { return Err(changed()); }
        // A prior exact publication is a historical receipt, not a new share.
        return Ok((successor_publication_reply(saved),None));
    }
    let preview = preview_assigned_plan_successor(tx, user, id, operation, &input.review)?;
    if preview["previewDigest"].as_str() != Some(&draft.preview_digest) { return Err(changed()); }
    let reviewer = preview["preview"]["reviewer"]["id"].as_str().ok_or_else(changed)?;
    let receipt = AssignedPlanSuccessorPublication {
        task_id:id.to_owned(), original_result_id:draft.original_result_id, parent_id:draft.parent_id,
        draft_id:draft.id, digest:draft.digest, reviewer_id:reviewer.to_owned(),
        workflow_revision:input.review.workflow_revision, reviewed_revision:input.review.reviewed_revision,
        published_at:now_ms(), request_digest,
    };
    if !tx.insert_assigned_plan_successor_publication(&receipt)? { return Err(changed()); }
    let task = find_task(tx,id)?;
    let binding = format!("{}:{}",receipt.original_result_id,receipt.parent_id);
    tx.notification_put(&task.org_id, NotificationAbout::AssignedPlanSuccessorReady { task:id, binding:&binding },
        &receipt.reviewer_id, &user.id, "")?;
    let change = assigned_plan_inbox_change(&task,&receipt.reviewer_id);
    Ok((successor_publication_reply(receipt),change))
}

fn current_published_assigned_successor(
    tx: &mut Tx<'_>, user: &User, id: &str, original: &str, parent: &str,
) -> MiniResult<(AssignedPlanSuccessorDraft, AssignedPlanSuccessorPublication)> {
    let absent = || MiniError::not_found("No successor is published for this exact review.");
    let (prior, parent_review) = current_published_assigned_revision(tx, user, id, original)?;
    if prior.id != parent { return Err(absent()); }
    if !tx.assigned_agent_revision_decision(id, original, parent, &user.id)?.is_some_and(|d|
        d.decision == "changes-requested" && d.plan_digest == prior.digest && d.reviewer_id == user.id &&
        d.workflow_revision == parent_review.workflow_revision && d.reviewed_revision == parent_review.reviewed_revision
    ) { return Err(absent()); }
    let child = tx.assigned_plan_successor_draft(&prior.admission_id, parent)?
        .filter(|c| c.original_result_id == original).ok_or_else(absent)?;
    let receipt = tx.assigned_plan_successor_publication(&child.id)?.filter(|p|
        p.task_id == id && p.original_result_id == original && p.parent_id == parent && p.digest == child.digest &&
        p.reviewer_id == user.id && p.workflow_revision == parent_review.workflow_revision &&
        p.reviewed_revision == parent_review.reviewed_revision
    ).ok_or_else(absent)?;
    Ok((child,receipt))
}

pub(crate) fn assigned_plan_successor_for_notice(
    tx: &mut Tx<'_>, user: &User, task: &str, original: &str, parent: &str,
) -> MiniResult<Option<AssignedPlanSuccessorDraft>> {
    let (draft, _) = match current_published_assigned_successor(tx,user,task,original,parent) {
        Ok(current) => current,
        Err(e) if matches!(e.code, ErrorCode::NotFound | ErrorCode::Forbidden) => return Ok(None),
        Err(e) => return Err(e),
    };
    Ok(if tx.assigned_plan_successor_decision(task,original,parent,&draft.id,&user.id)?.is_none() { Some(draft) } else { None })
}

pub(crate) fn assigned_plan_successor_outcome_for_notice(
    tx: &mut Tx<'_>, user: &User, task: &TaskRow, original: &str, parent: &str,
) -> MiniResult<Option<AssignedAgentRevisionDecision>> {
    let Some(prior) = assigned_plan_revision_outcome(tx,user,task,original)?.filter(|r| r.draft_id == parent) else { return Ok(None); };
    let Some(reviewer) = tx.user_by_id(&prior.reviewer_id)? else { return Ok(None); };
    let (draft, _) = match current_published_assigned_successor(tx,&reviewer,&task.id,original,parent) {
        Ok(current) => current,
        Err(e) if matches!(e.code, ErrorCode::NotFound | ErrorCode::Forbidden) => return Ok(None),
        Err(e) => return Err(e),
    };
    tx.assigned_plan_successor_decision(&task.id,original,parent,&draft.id,&user.id)
}

pub fn read_published_assigned_successor(
    tx: &mut Tx<'_>, user: &User, id: &str, original: &str, parent: &str,
) -> MiniResult<Value> {
    let (child, receipt) = current_published_assigned_successor(tx, user, id, original, parent)?;
    Ok(json!({
        "kind":"assigned-plan-published-successor","version":3,"parentVersion":2,"supportsRevisionDecision":true,
        "taskId":id,"originalResultId":original,"parentId":parent,"publishedAt":receipt.published_at,
        "workflowRevision":receipt.workflow_revision,"reviewedRevision":receipt.reviewed_revision,
        "plan":{"id":child.id,"digest":child.digest,"output":child.output},
    }))
}

fn successor_decision_reply(parent: &str, receipt: AssignedAgentRevisionDecision) -> Value {
    json!({"kind":"assigned-plan-successor-decision","version":3,"parentId":parent,"receipt":receipt})
}

pub fn read_assigned_plan_successor_decision(
    tx: &mut Tx<'_>, user: &User, id: &str, original: &str, parent: &str, child: &str,
) -> MiniResult<Value> {
    check_assigned_plan_receipt_access(tx, user, id)?;
    let receipt = tx.assigned_plan_successor_decision(id, original, parent, child, &user.id)?
        .ok_or_else(|| MiniError::not_found("No decision was recorded for this exact successor."))?;
    Ok(successor_decision_reply(parent, receipt))
}

pub(crate) fn decide_assigned_plan_successor(
    tx: &mut Tx<'_>, user: &User, id: &str, original: &str, parent: &str, child: &str,
    input: AssignedAgentRevisionDecisionIn,
) -> MiniResult<(Value, Option<AssignedPlanInboxChange>)> {
    let feedback = match (input.decision.as_str(),input.acknowledgment.as_str(),input.feedback.as_deref()) {
        ("signed-off","successor-text-plan-only",None) => None,
        ("changes-requested","successor-text-plan-changes",Some(feedback)) => {
            let feedback = feedback.replace("\r\n","\n").trim().to_owned();
            if feedback.is_empty() || feedback.len() > 2000 ||
                feedback.chars().any(|c| c.is_control() && c != '\n' && c != '\t') {
                return Err(MiniError::invalid("Enter 1–2,000 bytes of plain-text feedback."));
            }
            Some(feedback)
        }
        _ => return Err(MiniError::invalid("Confirm a decision on the successor text only.")),
    };
    check_assigned_plan_receipt_access(tx, user, id)?;
    let changed = || review_error("assigned_agent_successor_decision_changed",
        "Open the exact current successor and confirm its own review again.", ErrorCode::Conflict);
    if let Some(r) = tx.assigned_plan_successor_decision(id, original, parent, child, &user.id)?.filter(|r| r.reviewer_id == user.id) {
        if r.plan_digest != input.plan_digest || r.workflow_revision != input.workflow_revision ||
            r.reviewed_revision != input.reviewed_revision || r.decision != input.decision || r.feedback != feedback {
            return Err(changed());
        }
        return Ok((successor_decision_reply(parent, r),None));
    }
    let (current,publication) = current_published_assigned_successor(tx, user, id, original, parent)?;
    if current.id != child || current.digest != input.plan_digest || publication.workflow_revision != input.workflow_revision ||
        publication.reviewed_revision != input.reviewed_revision { return Err(changed()); }
    let receipt = AssignedAgentRevisionDecision {
        task_id:id.to_owned(),original_result_id:original.to_owned(),draft_id:current.id,plan_digest:current.digest,
        reviewer_id:user.id.clone(),workflow_revision:publication.workflow_revision,reviewed_revision:publication.reviewed_revision,
        decision:input.decision,feedback,recorded_at:now_ms(),
    };
    if !tx.insert_assigned_plan_successor_decision(&receipt)? { return Err(changed()); }
    let task = find_task(tx,id)?;
    if let Some(Address::User { id:author, host:None }) = &task.assignee {
        let binding = format!("{original}:{parent}");
        tx.notification_put(&task.org_id, NotificationAbout::AssignedPlanSuccessorDecided { task:id, binding:&binding },
            author, &user.id, "")?;
    }
    let change = assigned_plan_inbox_change(&task,&user.id);
    Ok((successor_decision_reply(parent,receipt),change))
}

/// Read the one published successor to the original plan, only from its current named review.
pub fn read_published_assigned_revision(
    tx: &mut Tx<'_>, user: &User, id: &str, original: &str,
) -> MiniResult<Value> {
    let (draft,receipt) = current_published_assigned_revision(tx, user, id, original)?;
    Ok(json!({
        "taskId":id, "workflowRevision":receipt.workflow_revision, "reviewedRevision":receipt.reviewed_revision,
        "originalResultId":original, "version":2, "publishedAt":receipt.published_at, "supportsRevisionDecision":true,
        "plan":{"id":draft.id,"digest":draft.digest,"output":draft.output},
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignedAgentRevisionDecisionIn {
    plan_digest: String,
    workflow_revision: String,
    reviewed_revision: String,
    acknowledgment: String,
    decision: String,
    feedback: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedAgentRevisionDecision {
    pub task_id: String,
    pub original_result_id: String,
    pub draft_id: String,
    pub plan_digest: String,
    pub reviewer_id: String,
    pub workflow_revision: String,
    pub reviewed_revision: String,
    pub decision: String,
    pub feedback: Option<String>,
    pub recorded_at: i64,
}

fn revision_decision_reply(receipt: AssignedAgentRevisionDecision) -> Value {
    json!({"kind":"revised-text-plan-decision","version":2,"receipt":receipt})
}

pub fn read_assigned_revision_decision(
    tx: &mut Tx<'_>, user: &User, id: &str, original: &str, draft: &str,
) -> MiniResult<Value> {
    check_assigned_plan_receipt_access(tx, user, id)?;
    let receipt = tx.assigned_agent_revision_decision(id, original, draft, &user.id)?
        .ok_or_else(|| MiniError::not_found("No decision is recorded for this exact revised plan."))?;
    Ok(revision_decision_reply(receipt))
}

pub(crate) fn decide_assigned_revision(
    tx: &mut Tx<'_>, user: &User, id: &str, original: &str, draft: &str, input: AssignedAgentRevisionDecisionIn,
) -> MiniResult<(Value, Option<AssignedPlanInboxChange>)> {
    let feedback = match (input.decision.as_str(),input.acknowledgment.as_str(),input.feedback) {
        ("signed-off","revised-text-plan-only",None) => None,
        ("changes-requested","revised-text-plan-changes",Some(feedback)) => {
            let feedback = feedback.replace("\r\n","\n").trim().to_owned();
            if feedback.is_empty() || feedback.len() > 2000 ||
                feedback.chars().any(|ch| ch.is_control() && ch != '\n' && ch != '\t') {
                return Err(MiniError::invalid("Enter 1–2,000 bytes of plain-text feedback."));
            }
            Some(feedback)
        }
        _ => return Err(MiniError::invalid("Confirm a decision on the revised text plan only.")),
    };
    check_assigned_plan_receipt_access(tx, user, id)?;
    let changed = || review_error("assigned_agent_revision_decision_changed",
        "Open the exact current revised plan and confirm its review again.", ErrorCode::Conflict);
    if let Some(receipt) = tx.assigned_agent_revision_decision(id, original, draft, &user.id)?
        .filter(|r| r.reviewer_id == user.id) {
        if receipt.plan_digest != input.plan_digest || receipt.workflow_revision != input.workflow_revision ||
            receipt.reviewed_revision != input.reviewed_revision || receipt.decision != input.decision ||
            receipt.feedback != feedback { return Err(changed()); }
        return Ok((revision_decision_reply(receipt), None));
    }
    let (current,publication) = current_published_assigned_revision(tx, user, id, original)?;
    if current.id != draft || current.digest != input.plan_digest || publication.workflow_revision != input.workflow_revision ||
        publication.reviewed_revision != input.reviewed_revision { return Err(changed()); }
    let receipt = AssignedAgentRevisionDecision {
        task_id:id.to_owned(), original_result_id:original.to_owned(), draft_id:current.id, plan_digest:current.digest,
        reviewer_id:user.id.clone(), workflow_revision:publication.workflow_revision, reviewed_revision:publication.reviewed_revision,
        decision:input.decision, feedback, recorded_at:now_ms(),
    };
    if !tx.insert_assigned_agent_revision_decision(&receipt)? { return Err(changed()); }
    let task = find_task(tx, id)?;
    if let Some(Address::User { id: author, host: None }) = &task.assignee {
        tx.notification_put(&task.org_id, NotificationAbout::AssignedPlanRevisionDecided { task:id, original },
            author, &user.id, "")?;
    }
    let change = assigned_plan_inbox_change(&task, &user.id);
    Ok((revision_decision_reply(receipt), change))
}

pub(crate) fn request_assigned_plan_changes(
    tx: &mut Tx<'_>, user: &User, id: &str, result: &str, input: AssignedAgentPlanChangesIn,
) -> MiniResult<(Value, Option<AssignedPlanInboxChange>)> {
    let feedback = input.feedback.replace("\r\n","\n");
    let feedback = feedback.trim();
    if input.acknowledgment != "text-plan-changes" || feedback.is_empty() || feedback.len() > 2000 ||
        feedback.chars().any(|ch| ch.is_control() && ch != '\n' && ch != '\t') {
        return Err(MiniError::invalid("Confirm changes to the text plan and enter 1–2,000 bytes of plain-text feedback."));
    }
    check_assigned_plan_receipt_access(tx, user, id)?;
    let changed = || review_error(
        "assigned_agent_plan_review_changed", "Open the current plan and task review before requesting changes.", ErrorCode::Conflict,
    );
    if let Some(receipt) = tx.assigned_agent_plan_changes(id, result, &user.id)?.filter(|receipt| receipt.reviewer_id == user.id) {
        if receipt.plan_digest != input.plan_digest || receipt.workflow_revision != input.workflow_revision ||
            receipt.reviewed_revision != input.reviewed_revision || receipt.feedback != feedback { return Err(changed()); }
        return Ok((changes_receipt(receipt), None));
    }
    let (current, workflow, revision) = current_assigned_agent_plan_review(tx, user, id)?;
    if current.id != result || current.digest != input.plan_digest || workflow != input.workflow_revision ||
        revision != input.reviewed_revision { return Err(changed()); }
    let receipt = AssignedAgentPlanChanges {
        task_id:id.to_owned(), result_id:current.id, reviewer_id:user.id.clone(), plan_digest:current.digest,
        workflow_revision:workflow, reviewed_revision:revision, feedback:feedback.to_owned(), recorded_at:now_ms(),
    };
    if !tx.insert_assigned_agent_plan_changes(&receipt.result_id, &receipt.feedback, receipt.recorded_at)? {
        return Err(assigned_plan_already_decided("This exact plan already has a sign-off."));
    }
    let task = find_task(tx, id)?;
    if let Some(Address::User { id: recipient, host: None }) = &task.assignee {
        tx.notification_put(&task.org_id, NotificationAbout::AssignedPlanChanges { task:id, result },
            recipient, &user.id, "")?;
    }
    let change = assigned_plan_inbox_change(&task, &user.id);
    Ok((changes_receipt(receipt), change))
}


#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CompletionReceiptQuery {
    task_revision: String,
    workflow_revision: String,
}

pub fn completion_receipt(tx: &mut Tx<'_>, user: &User, id: &str, input: &CompletionReceiptQuery) -> MiniResult<Value> {
    let task = find_task(tx, id)?;
    let scope = Scope::of_task(&task);
    require(tx, user, Perm::ReadTasks, &scope)?;
    if input.task_revision.len() != 64 || !input.task_revision.bytes().all(|b| b.is_ascii_hexdigit())
        || input.workflow_revision.is_empty() || input.workflow_revision.len() > 128
        || !input.workflow_revision.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(MiniError::invalid("Provide the task and workflow revisions shown in the completion review."));
    }
    let recorded_at = tx.reviewed_completion_at(&scope.org_id, &user.id, id, &input.task_revision, &input.workflow_revision)?;
    Ok(json!({"column":task.column_id,"receipt":recorded_at.map(|at| json!({"recordedAt":at}))}))
}

/// A notice routes to the current author only while their exact plan still needs a revision.
pub(crate) fn can_see_assigned_plan_changes(
    tx: &mut Tx<'_>, user: &User, task: &TaskRow, result: &str,
) -> MiniResult<bool> {
    if !matches!(&task.assignee, Some(Address::User { id, host: None }) if id == &user.id) ||
        !tx.org_member(&task.org_id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active) ||
        !perm::can(tx, user, Perm::WriteTasks, &Scope::of_task(task).target())? {
        return Ok(false);
    }
    let Some(feedback) = tx.assigned_agent_plan_changes(&task.id, result, &user.id)? else { return Ok(false); };
    let Some(reviewer) = tx.user_by_id(&feedback.reviewer_id)? else { return Ok(false); };
    if reviewer.id == user.id ||
        !tx.org_member(&task.org_id, &reviewer.id)?.is_some_and(|m| m.status == MemberStatus::Active) {
        return Ok(false);
    }
    let (plan, workflow, revision) = match current_assigned_agent_plan_review(tx, &reviewer, &task.id) {
        Ok(current) => current,
        Err(e) if matches!(e.code, ErrorCode::NotFound | ErrorCode::Forbidden) => return Ok(false),
        Err(e) => return Err(e),
    };
    if plan.id != result || plan.digest != feedback.plan_digest || workflow != feedback.workflow_revision ||
        revision != feedback.reviewed_revision { return Ok(false); }
    if let Some(draft) = tx.assigned_agent_revision_draft(&plan.admission_id)? {
        if tx.assigned_agent_revision_publication(&draft.id)?.is_some() { return Ok(false); }
    }
    Ok(true)
}

/// This compares the exact view that person reviewed, including the field schema. It neither reveals hidden task
/// data nor grants access. A colleague with different visibility must open their own review.
fn task_review_revision(
    user: &User, task: &Value, fields: &[FieldDef], reference: Option<&Value>, binding: Option<&ReviewBinding>,
) -> String {
    if let Some(binding) = binding {
        let scoped = json!(["task-review-coverage-v1", user.id, task, fields, reference, binding.offer_id, binding.active_reviewer]);
        return crate::service::hash_token(&scoped.to_string());
    }
    let reviewed = match reference {
        Some(reference) => json!(["task-review-v2", user.id, task, fields, reference]),
        None => json!(["task-review-v1", user.id, task, fields]),
    };
    crate::service::hash_token(&reviewed.to_string())
}

fn exact_project_review<'a>(task: &TaskRow, workflow: Option<&'a boardcfg::ReviewWorkflow>) -> Option<&'a boardcfg::ReviewWorkflow> {
    workflow.filter(|rule| task.project_id.is_some() && rule.require_exact_review && task.column_id == rule.review_column)
}

/// A neighboring task can leave Review and compact this card's display position without changing the review.
/// Scope this distinct proof to Done and the exact workflow; regular task edits keep the original fingerprint.
fn completion_review_revision(
    user: &User, task: &Value, fields: &[FieldDef], reference: Option<&Value>,
    binding: Option<&ReviewBinding>, rule: &boardcfg::ReviewWorkflow,
) -> String {
    let mut task = task.clone();
    if let Some(item) = task.as_object_mut() {
        item.remove("order");
    }
    let content = task_review_revision(user, &task, fields, reference, binding);
    crate::service::hash_token(&json!(["task-review-completion-v1", rule.revision, content]).to_string())
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "kebab-case", rename_all_fields = "camelCase")]
enum AssignedPlanCompletion {
    AwaitingPublication,
    AwaitingDecision,
    ChangesRequested,
    SignedOff { reviewed_revision: String },
}

/// Only a change request on the exact current assigned plan adds a completion requirement.
fn assigned_plan_completion(
    tx: &mut Tx<'_>, user: &User, task: &str, rule: &boardcfg::ReviewWorkflow, revision: &str,
) -> MiniResult<Option<AssignedPlanCompletion>> {
    use AssignedPlanCompletion::*;
    if user.id != rule.reviewer_id { return Ok(None); }
    let Some(plan) = tx.assigned_agent_plan_for_review(task, &user.id, &rule.revision, revision)? else {
        return Ok(None);
    };
    if !tx.assigned_agent_plan_changes(task, &plan.id, &user.id)?.is_some_and(|change|
        change.reviewer_id == user.id && change.plan_digest == plan.digest &&
        change.workflow_revision == rule.revision && change.reviewed_revision == revision) {
        return Ok(None);
    }
    let Some(draft) = tx.assigned_agent_revision_draft(&plan.admission_id)?
        .filter(|draft| draft.original_result_id == plan.id) else { return Ok(Some(AwaitingPublication)); };
    let Some(publication) = tx.assigned_agent_revision_publication(&draft.id)?.filter(|p|
        p.task_id == task && p.original_result_id == plan.id && p.digest == draft.digest && p.reviewer_id == user.id &&
        p.workflow_revision == rule.revision && p.reviewed_revision == revision
    ) else { return Ok(Some(AwaitingPublication)); };
    let Some(decision) = tx.assigned_agent_revision_decision(task, &plan.id, &draft.id, &user.id)?.filter(|d|
        d.plan_digest == publication.digest && d.reviewer_id == user.id && d.workflow_revision == rule.revision &&
        d.reviewed_revision == revision
    ) else { return Ok(Some(AwaitingDecision)); };
    if decision.decision == "changes-requested" {
        if let Some(child) = tx.assigned_plan_successor_draft(&draft.admission_id, &draft.id)?
            .filter(|c| c.original_result_id == plan.id) {
            if let Some(published) = tx.assigned_plan_successor_publication(&child.id)? {
                // Do not use a version 2 decision as a completion proof after publication of version 3.
                if published.task_id != task || published.parent_id != draft.id || published.original_result_id != plan.id ||
                    published.reviewer_id != user.id || published.workflow_revision != rule.revision ||
                    published.reviewed_revision != revision || published.digest != child.digest {
                    return Ok(Some(AwaitingDecision));
                }
                let Some(outcome) = tx.assigned_plan_successor_decision(task, &plan.id, &draft.id, &child.id, &user.id)?
                    .filter(|d| d.plan_digest == child.digest && d.reviewer_id == user.id &&
                        d.workflow_revision == rule.revision && d.reviewed_revision == revision)
                    else { return Ok(Some(AwaitingDecision)); };
                if outcome.decision != "signed-off" || outcome.feedback.is_some() { return Ok(Some(ChangesRequested)); }
                let proof = crate::service::hash_token(&json!([
                    "task-review-assigned-plan-successor-completion-v1",task,user.id,rule.revision,revision,
                    plan.id,draft.id,child.id,child.digest,outcome.recorded_at,
                ]).to_string());
                return Ok(Some(SignedOff { reviewed_revision:proof }));
            }
        }
    }
    if decision.decision != "signed-off" || decision.feedback.is_some() {
        return Ok(Some(ChangesRequested));
    }
    let proof = crate::service::hash_token(&json!([
        "task-review-assigned-plan-completion-v1", task, user.id, rule.revision, revision,
        plan.id, draft.id, draft.digest, decision.recorded_at,
    ]).to_string());
    Ok(Some(SignedOff { reviewed_revision: proof }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProposeTaskText {
    reviewed_revision: String,
    title: Option<String>,
    notes: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PreviewTaskText {
    left_id: String,
    right_id: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StoredTaskProposal {
    task_id: String,
    base_revision: String,
    title: Option<String>,
    notes: Option<String>,
}

fn shared_task_base(t: &TaskRow, defs: &[FieldDef]) -> String {
    crate::service::hash_token(&json!(["task-text-v1", t.id, t.updated_at, t.title, t.notes, defs]).to_string())
}

pub fn list_task_text_proposals(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let task = find_task(tx, id)?;
    let sc = Scope::of_task(&task);
    require(tx, user, Perm::ReadTasks, &sc)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(sc.org_id.clone()))?;
    let project = sc.project_id.as_deref().ok_or_else(|| MiniError::not_found("Proposals not found."))?;
    let cfg = boardcfg::load_board_config(tx, &sc.org_id, &sc.workspace_id, sc.project_id.as_deref())?;
    let base = shared_task_base(&task, &cfg.fields);
    let candidates = tx.task_edit_proposals(&sc.org_id, project, &task.id, &base, now_ms())?;
    let items: Vec<_> = candidates.iter().map(|s| crate::service::snapshots::meta(tx, s)).collect::<MiniResult<_>>()?;
    Ok(json!({"proposals":items,"applyReceipts":true}))
}

pub fn propose_task_text(tx: &mut Tx<'_>, user: &User, id: &str, input: ProposeTaskText) -> MiniResult<Value> {
    let t = find_task(tx, id)?;
    let sc = Scope::of_task(&t);
    require(tx, user, Perm::WriteTasks, &sc)?;
    perm::require(tx, user, Perm::CreateSnapshot, &Target::Org(sc.org_id.clone()))?;
    let project = sc.project_id.as_ref()
        .ok_or_else(|| MiniError::invalid("Task proposals require a shared project."))?;
    let project = tx.project_by_id(project)?.filter(|p| p.org_id == sc.org_id)
        .ok_or_else(|| MiniError::not_found("Project not found."))?;
    let cfg = boardcfg::load_board_config(tx, &sc.org_id, &sc.workspace_id, sc.project_id.as_deref())?;
    let count = comments_json(tx, user, &t.id)?.len() as i64;
    let task = task_json(tx, user, &mut Names::default(), &t, count, &cfg.fields)?;
    let reference = crate::service::external_review::completion_reference(tx, user, sc.project_id.as_deref(), id)?;
    let binding = review_coverage::binding(tx, &t, cfg.review_workflow.as_ref())?;
    if input.reviewed_revision != task_review_revision(user, &task, &cfg.fields, reference.as_ref(), binding.as_ref()) {
        return Err(review_error("reviewed_task_changed", "The task changed. Review it again before sharing a proposal.", ErrorCode::Conflict));
    }
    let title = input.title.as_deref().map(clean_title).transpose()?.filter(|s| s != &t.title);
    let notes = input.notes.as_deref().map(clean_notes).transpose()?.filter(|s| s != &t.notes);
    if title.is_none() && notes.is_none() {
        return Err(MiniError::invalid("Propose a different title or notes."));
    }
    if title.iter().chain(notes.iter()).any(|text| !crate::redact::scan(text).is_empty()) {
        return Err(MiniError::invalid("The proposal appears to contain a secret. Remove it before sharing."));
    }
    let item = StoredTaskProposal { task_id: t.id.clone(), base_revision: shared_task_base(&t, &cfg.fields), title, notes };
    let content = serde_json::to_string(&item).map_err(|_| MiniError::internal("Could not encode the proposal."))?;
    // The shared card gets a generic title. Do not copy task prose into the audit event or a public link.
    let s = crate::service::snapshots::publish_project_proposal(tx, user, &project, &content, now_ms())?;
    Ok(json!({"proposal": crate::service::snapshots::meta(tx, &s)?}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplyTaskText {
    left_id: String,
    right_id: String,
    merge_revision: String,
    #[serde(default)]
    choices: TaskTextChoices,
    #[serde(default)]
    request_id: Option<String>,
}

pub struct TaskMergeReceipt {
    pub task_id: String,
    pub actor_id: String,
    pub request_id: String,
    pub merge_revision: String,
    pub fingerprint: String,
    pub applied: bool,
    pub recorded_at: i64,
}

impl TaskMergeReceipt {
    fn view(&self) -> Value {
        json!({"taskId":self.task_id,"requestId":self.request_id,"mergeRevision":self.merge_revision,
            "applied":self.applied,"recordedAt":self.recorded_at})
    }
}

fn valid_merge_request(request: &str) -> bool {
    !request.is_empty() && request.len() <= 128 &&
        request.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

pub fn task_merge_receipt(tx: &mut Tx<'_>, user: &User, id: &str, request: &str) -> MiniResult<Value> {
    let task = find_task(tx, id)?;
    let scope = Scope::of_task(&task);
    require(tx, user, Perm::WriteTasks, &scope)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(scope.org_id))?;
    let missing = || MiniError::not_found("No matching task proposal apply has been confirmed.");
    if !valid_merge_request(request) { return Err(missing()); }
    Ok(tx.task_merge_receipt(id, &user.id, request)?.ok_or_else(missing)?.view())
}

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct TaskTextChoices {
    title: Option<TextChoice>,
    notes: Option<TextChoice>,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum TextChoice {
    KeepCurrent,
    Left,
    Right,
}

#[derive(Serialize)]
struct TextConflict {
    field: &'static str,
    current: String,
    left: String,
    right: String,
}

#[derive(Default, Serialize)]
struct SafeTaskText {
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    notes: Option<String>,
}

struct TaskTextReview {
    task: TaskRow,
    left: crate::model::SnapshotRow,
    right: crate::model::SnapshotRow,
    safe: SafeTaskText,
    conflicts: Vec<TextConflict>,
    reviewed_revision: String,
    merge_revision: String,
}

pub fn preview_task_text(tx: &mut Tx<'_>, user: &User, id: &str, input: PreviewTaskText) -> MiniResult<Value> {
    let review = load_task_text_review(tx, user, id, &input.left_id, &input.right_id)?;
    Ok(json!({
        "taskId": review.task.id,
        "left": crate::service::snapshots::meta(tx, &review.left)?,
        "right": crate::service::snapshots::meta(tx, &review.right)?,
        "safePatch": review.safe,
        "conflicts": review.conflicts,
        "mergeRevision": review.merge_revision,
    }))
}

pub fn apply_task_text(tx: &mut Tx<'_>, user: &User, id: &str, input: ApplyTaskText) -> MiniResult<Value> {
    let current = find_task(tx, id)?;
    let scope = Scope::of_task(&current);
    require(tx, user, Perm::WriteTasks, &scope)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(scope.org_id))?;
    let request = if let Some(request_id) = &input.request_id {
        if !valid_merge_request(request_id) {
            return Err(MiniError::invalid("Choose a valid proposal apply request ID."));
        }
        let fingerprint = crate::service::hash_token(&json!([
            "task-proposal-confirmation-v1", &input.left_id, &input.right_id, &input.merge_revision, &input.choices
        ]).to_string());
        if let Some(recorded) = tx.task_merge_receipt(id, &user.id, request_id)? {
            if recorded.fingerprint != fingerprint {
                return Err(review_error("proposal_request_reused", "This request already confirms a different merge.", ErrorCode::Conflict));
            }
            // A retry reports the exact historical receipt, not a current task or new mutation.
            return Ok(json!({"applied":recorded.applied,"repeated":true,"receipt":recorded.view()}));
        }
        Some((request_id.clone(), fingerprint))
    } else { None };
    // Re-read both proposal snapshots, the destination and its permissions in this write transaction. A preview is not a grant.
    let review = load_task_text_review(tx, user, id, &input.left_id, &input.right_id)?;
    if input.merge_revision != review.merge_revision {
        return Err(review_error("proposal_preview_changed", "This proposal comparison changed. Review it again before applying.", ErrorCode::Conflict));
    }
    let choose = |field, choice| -> MiniResult<Option<String>> {
        match (review.conflicts.iter().find(|f| f.field == field), choice) {
            (None, None) | (Some(_), Some(TextChoice::KeepCurrent)) => Ok(None),
            (Some(f), Some(TextChoice::Left)) => Ok(Some(f.left.clone())),
            (Some(f), Some(TextChoice::Right)) => Ok(Some(f.right.clone())),
            (None, Some(_)) => Err(MiniError::invalid("Only fields with a conflict accept a choice.")),
            (Some(_), None) => Err(MiniError::invalid("Choose a value for each conflicting field.")),
        }
    };
    let title = choose("title", input.choices.title)?.or(review.safe.title);
    let notes = choose("notes", input.choices.notes)?.or(review.safe.notes);
    let applied = title.is_some() || notes.is_some();
    let mut output = if applied {
        let saved = update_task(tx, user, &review.task.id, TaskPatch {
            title, notes, reviewed_revision: Some(review.reviewed_revision), ..Default::default()
        })?;
        audit(tx, &review.task.org_id, user, None, "task.proposals.apply", "task", &review.task.id,
            json!({"projectId": review.task.project_id, "leftId": review.left.id, "rightId": review.right.id, "choices": input.choices}))?;
        json!({"applied":true,"task":saved["task"]})
    } else { json!({"applied":false}) };
    if let Some((request_id, fingerprint)) = request {
        let recorded = TaskMergeReceipt {
            task_id:review.task.id, actor_id:user.id.clone(), request_id, merge_revision:input.merge_revision,
            fingerprint, applied, recorded_at:now_ms(),
        };
        tx.insert_task_merge_receipt(&recorded)?;
        output["receipt"] = recorded.view();
        output["repeated"] = json!(false);
    }
    Ok(output)
}

fn load_task_text_review(tx: &mut Tx<'_>, user: &User, id: &str, left_id: &str, right_id: &str) -> MiniResult<TaskTextReview> {
    let task = find_task(tx, id)?;
    let sc = Scope::of_task(&task);
    require(tx, user, Perm::ReadTasks, &sc)?;
    let project = sc.project_id.as_deref().ok_or_else(|| MiniError::not_found("Proposals not found."))?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(sc.org_id.clone()))?;
    let now = now_ms();
    let read = |tx: &mut Tx<'_>, id: &str| -> MiniResult<(crate::model::SnapshotRow, StoredTaskProposal)> {
        let missing = || MiniError::not_found("A proposal is unavailable for this task.");
        let s = tx.snapshot_by_id(id)?.filter(|s| s.kind == crate::service::snapshots::TASK_PROPOSAL_KIND && s.visibility == "org"
            && s.org_id == sc.org_id && s.project_id.as_deref() == Some(project)
            && crate::service::snapshots::live(s, now)).ok_or_else(missing)?;
        let edit: StoredTaskProposal = serde_json::from_str(&s.content).map_err(|_| missing())?;
        if edit.task_id != task.id { return Err(missing()); }
        Ok((s, edit))
    };
    let (left, a) = read(tx, left_id)?;
    let (right, b) = read(tx, right_id)?;
    if left.created_by == right.created_by {
        return Err(MiniError::invalid("Choose proposals from two different teammates."));
    }
    let cfg = boardcfg::load_board_config(tx, &sc.org_id, &sc.workspace_id, sc.project_id.as_deref())?;
    if a.base_revision != b.base_revision || a.base_revision != shared_task_base(&task, &cfg.fields) {
        return Err(review_error("proposal_base_changed", "The proposals no longer have the same current task as their starting point. Open the latest task and make new proposals.", ErrorCode::Conflict));
    }

    let mut safe = SafeTaskText::default();
    let mut conflicts = Vec::new();
    for (field, current, l, r, target) in [
        ("title", &task.title, &a.title, &b.title, &mut safe.title),
        ("notes", &task.notes, &a.notes, &b.notes, &mut safe.notes),
    ] {
        match (l, r) {
            (Some(l), Some(r)) if l != r => conflicts.push(TextConflict {
                field, current: current.clone(), left: l.clone(), right: r.clone(),
            }),
            (Some(value), _) | (_, Some(value)) => *target = Some(value.clone()),
            (None, None) => {}
        }
    }
    let count = comments_json(tx, user, &task.id)?.len() as i64;
    let view = task_json(tx, user, &mut Names::default(), &task, count, &cfg.fields)?;
    let reference = crate::service::external_review::completion_reference(tx, user, sc.project_id.as_deref(), id)?;
    let binding = review_coverage::binding(tx, &task, cfg.review_workflow.as_ref())?;
    let reviewed_revision = task_review_revision(user, &view, &cfg.fields, reference.as_ref(), binding.as_ref());
    // Ordered IDs identify the immutable texts from which each conflict choice can take its value.
    let merge_revision = crate::service::hash_token(&json!(["task-merge-review-v1", left.id, right.id, reviewed_revision]).to_string());
    Ok(TaskTextReview { task, left, right, safe, conflicts, reviewed_revision, merge_revision })
}

fn review_error(reason: &str, message: &str, code: ErrorCode) -> MiniError {
    MiniError::new(code, message).with_detail(json!({"reason": reason}))
}

fn may_close_review(
    tx: &mut Tx<'_>, sc: &Scope, user: &User, rule: &boardcfg::ReviewWorkflow, coverage: Option<&ReviewBinding>,
) -> MiniResult<bool> {
    let reviewer = coverage.and_then(|binding| binding.active_reviewer.as_deref()).unwrap_or(&rule.reviewer_id);
    Ok(user.id == reviewer
        && tx.org_member(&sc.org_id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active))
}

pub fn update_task(tx: &mut Tx<'_>, user: &User, id: &str, mut p: TaskPatch) -> MiniResult<Value> {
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
    let (board, cfg) = board_with_config(tx, &sc)?;
    let binding = review_coverage::binding(tx, &t, cfg.review_workflow.as_ref())?;
    if let Some(revision) = &p.reviewed_revision {
        // This read and the write share the same immediate transaction. Never rebase a reviewed patch on our own.
        let count = comments_json(tx, user, &t.id)?.len() as i64;
        let task = task_json(tx, user, &mut Names::default(), &t, count, &cfg.fields)?;
        let reference = crate::service::external_review::completion_reference(tx, user, sc.project_id.as_deref(), id)?;
        let current = task_review_revision(user, &task, &cfg.fields, reference.as_ref(), binding.as_ref());
        let exact_completion = exact_project_review(&t, cfg.review_workflow.as_ref()).filter(|rule| {
            p.column.as_deref() == Some(rule.done_column.as_str())
                && p.workflow_revision.as_deref() == Some(rule.revision.as_str())
        });
        let mut accepted = *revision == current;
        if let Some(rule) = exact_completion {
            let completion = completion_review_revision(user, &task, &cfg.fields, reference.as_ref(), binding.as_ref(), rule);
            let plan = if binding.is_none() { assigned_plan_completion(tx, user, id, rule, &completion)? } else { None };
            accepted = match plan {
                Some(AssignedPlanCompletion::SignedOff { reviewed_revision }) => *revision == reviewed_revision,
                Some(_) => return Err(review_error("assigned_plan_changes_unresolved",
                    "The revised Agent plan needs sign-off before this task can be marked done.", ErrorCode::Conflict)),
                None => accepted || *revision == completion,
            };
        }
        if !accepted {
            return Err(review_error("reviewed_task_changed", "The task changed after review. Open the latest task and review the changes again.", ErrorCode::Conflict));
        }
    }
    discussion::merge_patch(tx, user, &cfg.fields, &t, &mut p)?;
    let via = clean_via(p.via.as_deref())?;
    let via_app = clean_via_app(via.as_deref(), p.via_app.as_deref())?;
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
        let (next, changed) = apply_fields(tx, user, &sc, &cfg.fields, &t.fields, input, false)?;
        if !changed.is_empty() {
            t.fields = next;
            fields.extend(changed.into_iter().map(|c| format!("field:{c}")));
        }
    }
    let target_column = match p.column.as_deref().filter(|c| !c.is_empty()) {
        Some(c) => valid_column(&board, c)?,
        None => t.column_id.clone(),
    };
    let changes_column = target_column != t.column_id;
    let moved = changes_column || p.index.is_some();
    let workflow = cfg.review_workflow.as_ref();
    if p.column.is_some() && p.workflow_revision.as_deref().is_some_and(|rev| workflow.map(|r| r.revision.as_str()) != Some(rev)) {
        return Err(review_error("stale_workflow", "The board's review workflow changed. Reload the board before moving the task.", ErrorCode::Conflict));
    }
    // Finishing past review is a person's call: an agent or app writing for the caller can bring work to Review, never
    // close it out (an agent must not approve its own work).
    if via.is_some()
        && target_column != t.column_id
        && cfg.done_column() == Some(target_column.as_str())
    {
        return Err(MiniError::forbidden(
            if workflow.is_some() {
                "Only the designated reviewer can mark a task done; an agent or app cannot do this for them."
            } else {
                "Only a person can move a task to the last column; an agent or app writing for them cannot."
            },
        )
        .with_detail(json!({"reason": "via_cannot_finish"})));
    }
    let finishing_review = workflow.filter(|rule| changes_column && rule.done_column == target_column);
    if let Some(rule) = finishing_review {
        if p.workflow_revision.as_deref() != Some(rule.revision.as_str()) {
            return Err(review_error("stale_workflow", "Open the current board before marking this task done.", ErrorCode::Conflict));
        }
        if t.column_id != rule.review_column {
            return Err(review_error("review_required", "Move this task to the review column before marking it done.", ErrorCode::Conflict));
        }
        if !may_close_review(tx, &sc, user, rule, binding.as_ref())? {
            let message = if binding.as_ref().is_some_and(|b| b.active_reviewer.is_some()) { "Only the reviewer covering this task can mark it done." }
                else { "Only the board's designated reviewer can mark this task done." };
            return Err(review_error("reviewer_required", message, ErrorCode::Forbidden));
        }
        if rule.require_exact_review {
            if p.reviewed_revision.is_none() {
                return Err(review_error("exact_review_required", "Open and confirm the exact saved task before marking it done.", ErrorCode::Conflict));
            }
            if !fields.is_empty() {
                return Err(review_error("review_separate_edits", "Save task edits in Review, then review that version separately before marking it done.", ErrorCode::Conflict));
            }
        }
    }
    if approval_relevant_change && (was_high_risk || t.risk == Risk::High) {
        if t.approval_status == "approved" {
            t.approval_status = if t.risk == Risk::High { "pending" } else { "none" }.into();
        }
        // High risk waits for its approval from the start, on a new task and on one that becomes it; what is high risk no
        // more waits for one that nobody could give.
        match (t.risk, t.approval_status.as_str()) {
            (Risk::High, "none") => t.approval_status = "pending".into(),
            (Risk::Low | Risk::Medium, "pending") => t.approval_status = "none".into(),
            _ => {}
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
        t.updated_at = now_ms().max(t.updated_at.saturating_add(1));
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
        reposition(tx, &board, &t.id, &target_column, p.index, p.above.as_deref())?;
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
        if let (true, Some(rule), Some(revision)) = (only_move, finishing_review, p.reviewed_revision.as_deref()) {
            // An edit-and-move can be legal for an older caller, but does not close the same content the reviewer read.
            let mut detail = json!({
                "workspaceId": t.workspace_id, "projectId": t.project_id,
                "taskRevision": revision, "workflowRevision": rule.revision, "outcome": "completed"
            });
            if let Some(coverage) = binding.as_ref().filter(|b| b.active_reviewer.as_deref() == Some(user.id.as_str())) {
                if !tx.complete_review_coverage(&t.id, &coverage.offer_id)? {
                    return Err(review_error("reviewed_task_changed", "Review coverage changed. Open the current task.", ErrorCode::Conflict));
                }
                detail["coverageId"] = json!(coverage.offer_id);
            }
            audit(tx, &t.org_id, user, None, "task.review.complete", "task", &t.id, detail)?;
        }
    }
    if let Some(a) = t.assignee.as_ref().filter(|a| before.as_ref() != Some(*a)) {
        assigned(tx, user, via.as_deref(), &t, a)?;
    }
    // Nobody is asked to do what somebody else has now, or what is done.
    let done = changes_column && cfg.done_column() == Some(t.column_id.as_str());
    if reassigned || done {
        tx.notifications_settle(&t.id, t.assignee.as_ref(), done)?;
    }
    let t = find_task(tx, &t.id)?;
    let count = tx.task_comment_count(&t.id)?;
    let mut names = Names::default();
    Ok(json!({"task": task_json(tx, user, &mut names, &t, count, &cfg.fields)?}))
}

fn dependency_cycle(
    tx: &mut Tx<'_>,
    org_id: &str,
    task_id: &str,
    blocker_id: &str,
) -> MiniResult<bool> {
    crate::service::portfolio::creates_cycle(tx, org_id, ("task", task_id), ("task", blocker_id))
}

fn dependency_task_result(tx: &mut Tx<'_>, user: &User, task: &TaskRow) -> MiniResult<Value> {
    let scope = Scope::of_task(task);
    let cfg = boardcfg::load_board_config(
        tx,
        &scope.org_id,
        &scope.workspace_id,
        scope.project_id.as_deref(),
    )?;
    let count = tx.task_comment_count(&task.id)?;
    let mut names = Names::default();
    Ok(json!({"task": task_json(tx, user, &mut names, task, count, &cfg.fields)?}))
}

pub fn add_dependency(
    tx: &mut Tx<'_>,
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
            "Both tasks must belong to the same organisation.",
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
    tx: &mut Tx<'_>,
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
    tx: &mut Tx<'_>,
    board_id: &str,
    from: &str,
    to: &str,
) -> MiniResult<()> {
    let rows = tx.tasks_for_board(board_id)?;
    let next = rows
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
    for (t, position) in moving.into_iter().zip(next..) {
        tx.set_task_position(&t.id, to, position)?;
    }
    Ok(())
}

pub fn move_task(tx: &mut Tx<'_>, user: &User, id: &str, m: MoveIn) -> MiniResult<Value> {
    update_task(
        tx,
        user,
        id,
        TaskPatch {
            column: Some(m.column),
            workflow_revision: m.workflow_revision,
            reviewed_revision: m.reviewed_revision,
            index: m.index,
            above: m.above,
            force: m.force,
            via: m.via,
            via_app: m.via_app,
            ..Default::default()
        },
    )
}

/// Creator or workspace admin (org owners/admins included), and never a guest.
fn task_allowed_for_delete(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<TaskRow> {
    let t = find_task(tx, id)?;
    let sc = Scope::of_task(&t);
    require(tx, user, Perm::WriteTasks, &sc)?;
    if t.created_by != user.id && !can_manage_workspace(tx, user, &sc)? {
        return Err(MiniError::forbidden(
            "Only the person who created this task or a workspace admin can delete it.",
        ));
    }
    crate::service::decisions::guard_delete(tx, &t)?;
    Ok(t)
}

fn delete_review(tx: &mut Tx<'_>, user: &User, t: &TaskRow) -> MiniResult<(String, usize)> {
    let cfg = boardcfg::load_board_config(tx, &t.org_id, &t.workspace_id, t.project_id.as_deref())?;
    let comments = tx.task_comments(&t.id)?;
    let mut comments_at: Vec<_> = comments.iter().map(|c| (&c.id, c.created_at)).collect();
    comments_at.sort_unstable();
    let card = task_json(tx, user, &mut Names::default(), t, comments_at.len() as i64, &cfg.fields)?;
    let links = tx.task_delete_links(&t.id)?;
    let binding = json!(["task-delete-review-v1", user.id, card, comments_at, links]);
    Ok((crate::service::hash_token(&binding.to_string()), comments.len()))
}

pub fn preview_task_delete(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let task = task_allowed_for_delete(tx, user, id)?;
    let (review, count) = delete_review(tx, user, &task)?;
    Ok(json!({"taskId":task.id,"title":task.title,"commentCount":count,"reviewedDeletion":review}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewedTaskDelete {
    pub reviewed_deletion: String,
}

pub fn delete_reviewed_task(tx: &mut Tx<'_>, user: &User, id: &str, input: ReviewedTaskDelete) -> MiniResult<Value> {
    let task = task_allowed_for_delete(tx, user, id)?;
    if input.reviewed_deletion.len() != 64 || !input.reviewed_deletion.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(MiniError::invalid("Review the current task before deleting it."));
    }
    if delete_review(tx, user, &task)?.0 != input.reviewed_deletion {
        return Err(MiniError::new(ErrorCode::Conflict, "The task or its shared records changed. Review it again before deleting."));
    }
    delete_task_row(tx, user, task)
}

pub fn delete_task(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let task = task_allowed_for_delete(tx, user, id)?;
    delete_task_row(tx, user, task)
}

fn delete_task_row(tx: &mut Tx<'_>, user: &User, t: TaskRow) -> MiniResult<Value> {
    let sc = Scope::of_task(&t);
    let board = board_or_default(tx, &sc)?;
    let kept_until = deleted::keep(tx, user, &t, now_ms())?;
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
    Ok(json!({"ok": true, "keptUntil": kept_until}))
}

pub fn list_comments(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let t = find_task(tx, id)?;
    require(tx, user, Perm::ReadTasks, &Scope::of_task(&t))?;
    Ok(json!({"comments": comments_json(tx, user, &t.id)?}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReadIn {
    /// The last comment that was in sight.
    pub up_to: String,
}

/// The caller read the comments of a task up to one: their own inbox rows about them are read. Nobody else is told.
pub fn read_comments(tx: &mut Tx<'_>, user: &User, id: &str, input: ReadIn) -> MiniResult<Value> {
    let t = find_task(tx, id)?;
    require(tx, user, Perm::ReadTasks, &Scope::of_task(&t))?;
    tx.notifications_looked(&t.id, &user.id, &input.up_to)?;
    Ok(json!({"ok": true}))
}

/// How a person's "I have this" on a task starts (`takeBody` in `ui/briefs/src/handover.ts`).
const TAKEN: &str = "I have this.";
/// And how the two answers to work they were asked to look at start: "not yet" (`sentBackBody`) and "it is fine" (`looksGoodBody`).
const LOOKED: [&str; 2] = ["Sent back.", "Looks good."];
/// How the request itself starts (`readyBody`).
const ASKED_TO_LOOK: &str = "Ready for review.";
/// What a rule of the team wrote for whoever set it off (`RULE_VIA` in `sdk/types/teamRules.ts`): not that person's answer to anybody.
pub(crate) const BY_RULE: &str = "Team rule";

pub fn add_comment(tx: &mut Tx<'_>, user: &User, id: &str, input: CommentIn) -> MiniResult<Value> {
    add_comment_to(tx, user, id, input, None)
}

/// `answered`: the comment on this task that it answers.
fn add_comment_to(tx: &mut Tx<'_>, user: &User, id: &str, input: CommentIn, answered: Option<&TaskComment>) -> MiniResult<Value> {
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
    let in_person = c.from.is_none() && c.via.as_deref() != Some(BY_RULE);
    if in_person {
        tx.notifications_answered(&t.id, &user.id)?;
    }
    if in_person && c.body.starts_with(TAKEN) {
        tx.notifications_taken(&t.id, &user.id)?;
    }
    if in_person && LOOKED.iter().any(|w| c.body.starts_with(w)) {
        // An answer to an earlier request says nothing of what was asked since.
        tx.notifications_reviewed(&t.id, &user.id, answered.filter(|a| a.body.starts_with(ASKED_TO_LOOK)).map(|a| a.created_at))?;
    }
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
pub fn org_tasks(tx: &mut Tx<'_>, user: &User, org: &str, f: &TaskFilter) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let assignee = f.assignee()?;
    let exact = match &assignee {
        Some(AssigneeFilter::Me) => Address::user(&user.id),
        Some(AssigneeFilter::Address(a)) => Some(a.clone()),
        _ => None,
    };
    let mut q = crate::store::OrgTaskQuery {
        assignee: exact.as_ref().map(Address::to_string),
        column: f.column.clone().filter(|c| !c.is_empty()),
        ..Default::default()
    };
    match &assignee {
        Some(AssigneeFilter::Unassigned) => q.unassigned = true,
        Some(AssigneeFilter::Bots) => q.bots = true,
        Some(AssigneeFilter::MyBots) => q.assignee_like = Some(format!("bot:{}/%", user.id)),
        Some(AssigneeFilter::Label(n)) => q.assignee_label = Some(n.clone()),
        _ => {}
    }
    q.milestone = match f.milestone.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
        Some("none") => Some(None),
        Some(m) => Some(Some(m.to_string())),
        None => None,
    };
    let page = match (f.limit, f.cursor.as_deref()) {
        (None, None) => None,
        (limit, cursor) => {
            q.after = match cursor.filter(|c| !c.is_empty()) {
                None => None,
                Some(c) => Some(
                    c.split_once(':')
                        .and_then(|(at, id)| Some((at.parse::<i64>().ok()?, id.to_string())))
                        .filter(|(_, id)| !id.is_empty())
                        .ok_or_else(|| MiniError::invalid("cursor is not one this endpoint gave out."))?,
                ),
            };
            Some(limit.unwrap_or(MAX_TASK_PAGE).clamp(1, MAX_TASK_PAGE))
        }
    };
    // Unpaged: one read of the narrowed tasks. Paged: newest-first batches until a page and one more are found
    // (the extra one says whether there is a next page); rows the caller may not read or that fail a filter SQL cannot
    // express are skipped on the way.
    let mut rows: Vec<TaskRow> = Vec::new();
    let mut more = false;
    let mut readable: HashMap<String, bool> = HashMap::new();
    loop {
        q.limit = page.map(|n| (n + 1).max(100));
        let batch = tx.tasks_for_org_query(&org.id, &q)?;
        let exhausted = q.limit.is_none_or(|l| batch.len() < l);
        if let Some(last) = batch.last() {
            q.after = Some((last.created_at, last.id.clone()));
        }
        for t in batch {
            if !f.matches(&t, &user.id, &assignee) {
                continue;
            }
            let sc = Scope::of_task(&t);
            let ok = match readable.get(&sc.key) {
                Some(v) => *v,
                None => {
                    let v = perm::can(tx, user, Perm::ReadTasks, &sc.target())?;
                    readable.insert(sc.key.clone(), v);
                    v
                }
            };
            if ok {
                rows.push(t);
            }
        }
        if let Some(n) = page {
            if rows.len() > n {
                rows.truncate(n);
                more = true;
                break;
            }
        }
        if exhausted {
            break;
        }
    }
    let ids: Vec<&str> = rows.iter().map(|t| t.id.as_str()).collect();
    let counts: HashMap<String, i64> = tx.task_comment_counts_for(&ids)?.into_iter().collect();
    let mut blockers = Blockers::load(tx, &rows)?;
    let mut boards: HashMap<String, (Board, BoardConfig)> = HashMap::new();
    let mut names = Names::default();
    let mut ws_names: HashMap<String, String> = HashMap::new();
    let mut project_names: HashMap<String, String> = HashMap::new();
    let mut out: Vec<(i64, usize, Value)> = Vec::new();
    for t in &rows {
        let sc = Scope::of_task(t);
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
        let mut v = task_json_in(
            tx,
            user,
            &mut names,
            t,
            counts.get(&t.id).copied().unwrap_or(0),
            &cfg.fields,
            Some(&mut blockers),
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
        let done = cfg.done_column() == Some(t.column_id.as_str());
        v["done"] = json!(done);
        // It has left the first column, where tasks wait: somebody is on it. The list spans boards, so a reader has no columns to tell by.
        v["begun"] = json!(!done && col_idx > 0 && col_idx != usize::MAX);
        out.push((t.created_at, col_idx, v));
    }
    let next = more.then(|| rows.last().map(|t| format!("{}:{}", t.created_at, t.id))).flatten();
    out.sort_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0)));
    let mut body = json!({"tasks": out.into_iter().map(|(_, _, v)| v).collect::<Vec<_>>()});
    if page.is_some() {
        body["nextCursor"] = json!(next);
    }
    Ok(body)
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

/// Puts `id` into `column` at `index` and renumbers the columns it touches 0..n. The number was counted on the board that person
/// was looking at, which a teammate may have changed since: while `above` is in the column, the place is right under it.
fn reposition(
    tx: &mut Tx<'_>,
    board: &Board,
    id: &str,
    column: &str,
    index: Option<usize>,
    above: Option<&str>,
) -> MiniResult<()> {
    let rows = tx.task_positions_for_board(&board.id)?;
    let mut moving_col: Option<&str> = None;
    let mut by_id: HashMap<&str, (&str, i64)> = HashMap::with_capacity(rows.len());
    let mut dest_rows: Vec<(&str, i64, i64)> = Vec::new();
    for (tid, col, pos, created) in &rows {
        if tid == id {
            moving_col = Some(col.as_str());
        }
        by_id.insert(tid.as_str(), (col.as_str(), *pos));
        if col == column {
            dest_rows.push((tid.as_str(), *pos, *created));
        }
    }
    let moving_col = moving_col.ok_or_else(|| MiniError::not_found("Task not found."))?;
    dest_rows.sort_by(|a, b| a.1.cmp(&b.1).then(a.2.cmp(&b.2)));
    let dest: Vec<String> = dest_rows.into_iter().map(|(tid, _, _)| tid.to_string()).collect();
    let under = above.and_then(|a| dest.iter().filter(|tid| *tid != id).position(|tid| tid == a));
    let index = index.map(|i| under.map_or(i, |u| u + 1));
    for (i, tid) in place(&dest, id, index).iter().enumerate() {
        let cur = by_id.get(tid.as_str()).copied();
        if cur
            .map(|(c, pos)| pos != i as i64 || c != column)
            .unwrap_or(true)
        {
            tx.set_task_position(tid, column, i as i64)?;
        }
    }
    if moving_col != column {
        let mut src_rows: Vec<(&str, i64, i64)> = rows
            .iter()
            .filter(|(tid, col, _, _)| col == moving_col && tid != id)
            .map(|(tid, _, pos, created)| (tid.as_str(), *pos, *created))
            .collect();
        src_rows.sort_by(|a, b| a.1.cmp(&b.1).then(a.2.cmp(&b.2)));
        for (i, (tid, pos, _)) in src_rows.into_iter().enumerate() {
            if pos != i as i64 {
                tx.set_task_position(tid, moving_col, i as i64)?;
            }
        }
    }
    Ok(())
}

/// Renumbers a column 0..n after a task left it.
fn compact(tx: &mut Tx<'_>, board: &Board, column: &str) -> MiniResult<()> {
    tx.compact_task_column(&board.id, column)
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
    let (y, m, d) = mini_contract::civil_from_days(now.div_euclid(86_400_000) + days);
    format!("{y:04}-{m:02}-{d:02}")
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
/// to the task's scope. Both say `via`, the agent or the team's rule that did it for them. The assignee is always in that audience: they, or the bot's owner, can at least read the board.
fn assigned(tx: &mut Tx<'_>, user: &User, via: Option<&str>, t: &TaskRow, a: &Address) -> MiniResult<()> {
    let owner = a.owner();
    if owner != user.id {
        tx.notification_put(&t.org_id, NotificationAbout::TaskAssigned { task: &t.id, assignee: a, via }, &owner, &user.id, &t.title)?;
    }
    let detail = json!({
        "title": t.title, "assignee": a, "assigneeLabel": event_label(tx, t)?, "owner": owner,
        "workspaceId": t.workspace_id, "projectId": t.project_id,
    });
    audit(tx, &t.org_id, user, via, "task.assign", "task", &t.id, detail)
}

/// The assignee's label in an event or audit row, which every reader of the board (and the org's admins) sees: a bot's name
/// only while the org shares bots.
pub(crate) fn event_label(tx: &mut Tx<'_>, t: &TaskRow) -> MiniResult<Option<String>> {
    Ok(match &t.assignee {
        Some(a) if a.is_bot() && !crate::service::bots::shared_in(tx, &t.org_id)? => Some(crate::service::bots::HIDDEN_BOT.to_string()),
        _ => t.assignee_label.clone(),
    })
}

/// The stored `(assignee, assignee_label)` for what the request asked. A person must be an active member who can work on the
/// board, or one of the caller's reports (directly or not) who can see it while the caller can too and is not a guest. A bot
/// must be registered (`org_bot_members`) and is called by its registered name, and its owner must be able to work on the
/// board; whose work it then starts on at once is its `accepts_from` (decided when the work runs, `work::trust`).
/// A lead bot (`acting_as`) assigns only its owner's other registered bots. Whoever has the task already (`current`) can keep it.
fn validate_assignee(
    tx: &mut Tx<'_>,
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
    // Somebody the caller is not told about here is refused like anyone else who is not on the board.
    let named = current == Some(&a) || named_here(tx, user, sc)?.is_none_or(|ids| ids.contains(&u.id));
    if !active || !named || !(works_here || managed) {
        let who = if a.is_bot() { format!("Bots of {}", u.name) } else { u.name.clone() };
        return Err(MiniError::invalid(format!("{who} cannot work on this board: {} is not a member of it.", u.name)));
    }
    if !a.is_bot() {
        return Ok((Some(a), None));
    }
    // Someone else's bot is theirs alone unless the org shares bots (docs/design/company-and-federation.md § 2, Decisions).
    // Said the same whether it is registered or not, so the refusal tells nothing about another person's bots.
    if a.owner() != user.id && current != Some(&a) && !crate::service::bots::shared_in(tx, &sc.org_id)? {
        return Err(MiniError::invalid("Bots are not shared in this organisation: only their owner gives them work.").with_detail(json!({"code": "bot_not_shared"})));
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
    fn bot(&mut self, tx: &mut Tx<'_>, reader: &str, org: &str, bot: &Address, name: String) -> MiniResult<String> {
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
    fn hides(&mut self, tx: &mut Tx<'_>, org: &str) -> MiniResult<bool> {
        if let Some(s) = self.shared.get(org) {
            return Ok(!*s);
        }
        let s = crate::service::bots::shared_in(tx, org)?;
        self.shared.insert(org.to_string(), s);
        Ok(!s)
    }

    fn user(&mut self, tx: &mut Tx<'_>, id: &str) -> MiniResult<Value> {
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
fn assignee_label(tx: &mut Tx<'_>, reader: &User, names: &mut Names, t: &TaskRow) -> MiniResult<Option<String>> {
    Ok(match &t.assignee {
        Some(Address::User { id, .. }) => names.user(tx, id)?["name"].as_str().map(String::from),
        Some(a @ Address::Bot { bot, .. }) => Some(names.bot(tx, &reader.id, &t.org_id, a, t.assignee_label.clone().unwrap_or_else(|| bot.clone()))?),
        Some(Address::System(_)) | None => t.assignee_label.clone(),
    })
}

fn dependency_details(
    tx: &mut Tx<'_>,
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
            let last = cfg.done_column().unwrap_or_default().to_string();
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

/// The blockers of a list of cards, read in two queries rather than two per card, with each blocker board's done column
/// and whether the reader may see each blocker's place worked out once. It lives for one list built in one transaction,
/// in which nothing it remembers can change; a single card, and every write, goes through [`dependency_details`].
struct Blockers {
    /// Each card's blockers, in [`dependency_details`] order.
    edges: HashMap<String, Vec<String>>,
    rows: HashMap<String, TaskRow>,
    /// Board id to its done column ("" for none), filled as blockers on that board are met.
    done_columns: HashMap<String, String>,
    /// (workspace, project) to "the reader may read tasks there", filled as blockers there are met.
    readable: HashMap<(String, Option<String>), bool>,
}

impl Blockers {
    fn load(tx: &mut Tx<'_>, cards: &[TaskRow]) -> MiniResult<Blockers> {
        let ids: Vec<&str> = cards.iter().map(|t| t.id.as_str()).collect();
        let mut edges: HashMap<String, Vec<String>> = HashMap::new();
        for (task, on) in tx.task_dependencies_for(&ids)? {
            edges.entry(task).or_default().push(on);
        }
        let mut wanted: Vec<&str> = edges.values().flatten().map(String::as_str).collect();
        wanted.sort_unstable();
        wanted.dedup();
        let rows = tx.tasks_by_ids(&wanted)?.into_iter().map(|t| (t.id.clone(), t)).collect();
        Ok(Blockers { edges, rows, done_columns: HashMap::new(), readable: HashMap::new() })
    }

    /// `task`'s `blockedBy` and `blocked`, as [`dependency_details`] gives them.
    fn of(&mut self, tx: &mut Tx<'_>, user: &User, task: &TaskRow) -> MiniResult<(Vec<Value>, bool)> {
        let Blockers { edges, rows, done_columns, readable } = self;
        let mut visible = Vec::new();
        let mut blocked = false;
        for blocker_id in edges.get(&task.id).map(Vec::as_slice).unwrap_or_default() {
            let Some(blocker) = rows.get(blocker_id) else {
                continue;
            };
            let last = match done_columns.get(&blocker.board_id) {
                Some(last) => last,
                None => {
                    let cfg = boardcfg::load_board_config(tx, &blocker.org_id, &blocker.workspace_id, blocker.project_id.as_deref())?;
                    let last = cfg.done_column().unwrap_or_default().to_string();
                    &*done_columns.entry(blocker.board_id.clone()).or_insert(last)
                }
            };
            let done = !last.is_empty() && blocker.column_id == *last;
            if !done {
                blocked = true;
            }
            let place = (blocker.workspace_id.clone(), blocker.project_id.clone());
            let can_read = match readable.get(&place) {
                Some(can) => *can,
                None => {
                    let can = perm::can(tx, user, Perm::ReadTasks, &Scope::of_task(blocker).target())?;
                    readable.insert(place, can);
                    can
                }
            };
            if can_read {
                visible.push(json!({"id": blocker.id, "title": blocker.title, "done": done}));
            }
        }
        Ok((visible, blocked))
    }
}

fn task_json(
    tx: &mut Tx<'_>,
    user: &User,
    names: &mut Names,
    t: &TaskRow,
    comments: i64,
    defs: &[FieldDef],
) -> MiniResult<Value> {
    task_json_in(tx, user, names, t, comments, defs, None)
}

/// [`task_json`], taking the card's blockers from `blockers` when a list has read them for all its cards.
fn task_json_in(
    tx: &mut Tx<'_>,
    user: &User,
    names: &mut Names,
    t: &TaskRow,
    comments: i64,
    defs: &[FieldDef],
    blockers: Option<&mut Blockers>,
) -> MiniResult<Value> {
    let created_by = names.user(tx, &t.created_by)?;
    let assignee_label = assignee_label(tx, user, names, t)?;
    let (blocked_by, blocked) = match blockers {
        Some(b) => b.of(tx, user, t)?,
        None => {
            let (blocked_by, blocked, _) = dependency_details(tx, user, t)?;
            (blocked_by, blocked)
        }
    };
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
fn shown_address(tx: &mut Tx<'_>, names: &mut Names, reader: &User, org: &str, a: Option<&Address>) -> MiniResult<Value> {
    Ok(match a {
        Some(b) if b.is_bot() && b.owner() != reader.id && names.hides(tx, org)? => json!(crate::service::bots::hidden_handle(org, b)),
        other => json!(other),
    })
}

fn comment_json(tx: &mut Tx<'_>, reader: &User, names: &mut Names, c: &TaskComment) -> MiniResult<Value> {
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

fn comments_json(tx: &mut Tx<'_>, reader: &User, task_id: &str) -> MiniResult<Vec<Value>> {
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
pub(crate) fn mark_hidden_bot(tx: &mut Tx<'_>, org_id: &str, detail: &mut Value) -> MiniResult<()> {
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
    tx: &mut Tx<'_>,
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

    /// "My tasks" as it was computed before the filters moved into SQL: every task of the org, newest first, kept
    /// when it passes the filter and its scope is readable, then ordered by column.
    /// Task ids in "My tasks" order, and `(created_at, id)` newest first.
    type Reference = (Vec<String>, Vec<(i64, String)>);

    fn my_tasks_reference(tx: &mut Tx<'_>, user: &User, f: &TaskFilter) -> MiniResult<Reference> {
        let org = crate::service::find_org(tx, "acme")?;
        let assignee = f.assignee()?;
        let mut kept = Vec::new();
        for t in tx.tasks_for_org(&org.id, None)? {
            let sc = Scope::of_task(&t);
            if !f.matches(&t, &user.id, &assignee) || !perm::can(tx, user, Perm::ReadTasks, &sc.target())? {
                continue;
            }
            let (board, _) = board_with_config(tx, &sc)?;
            let col = board.columns.iter().position(|c| c.id == t.column_id).unwrap_or(usize::MAX);
            kept.push((col, t.created_at, t.id));
        }
        let newest_first = kept.iter().map(|(_, at, id)| (*at, id.clone())).collect();
        kept.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1)));
        Ok((kept.into_iter().map(|(_, _, id)| id).collect(), newest_first))
    }

    fn task_ids(v: &Value) -> Vec<String> {
        v["tasks"].as_array().unwrap().iter().map(|t| t["id"].as_str().unwrap().to_string()).collect()
    }

    /// Without `limit`/`cursor` the result is exactly what it was (same tasks, same order) for every filter; with
    /// `limit`, the pages are consecutive newest-first slices of it, each in column order, and together all of it.
    #[test]
    fn my_tasks_match_the_old_result_and_page_newest_first() {
        let rt = crate::perf_bench::rt();
        let w = rt.block_on(crate::perf_bench::world(3, 1));
        rt.block_on(crate::perf_bench::many_tasks(&w, 600, 900));
        let c = rusqlite::Connection::open(&w.path).unwrap();
        c.execute_batch(
            "PRAGMA foreign_keys = OFF;
             UPDATE tasks SET created_at = (created_at / 5) * 5;
             UPDATE tasks SET column_id = 'doing' WHERE rowid % 3 = 0;
             UPDATE tasks SET column_id = 'done' WHERE rowid % 7 = 0;
             UPDATE tasks SET assignee = 'bot:u0/helper' WHERE rowid % 11 = 0;
             UPDATE tasks SET assignee = 'bot:u1/helper' WHERE rowid % 13 = 0;
             UPDATE tasks SET assignee = 'user:u1' WHERE rowid % 17 = 0;
             UPDATE tasks SET assignee = NULL, assignee_label = 'scout' WHERE rowid % 19 = 0;
             UPDATE tasks SET labels_json = '[\"Urgent\"]' WHERE rowid % 4 = 0;
             UPDATE tasks SET milestone_id = 'ms1' WHERE rowid % 6 = 0;",
        )
        .unwrap();
        drop(c);
        let filters = [
            json!({}),
            json!({"assignee": "me"}),
            json!({"assignee": "mybots"}),
            json!({"assignee": "bots"}),
            json!({"assignee": "unassigned"}),
            json!({"assignee": "agent:scout"}),
            json!({"assignee": "user:u1"}),
            json!({"column": "doing"}),
            json!({"milestone": "none"}),
            json!({"milestone": "ms1", "label": "urgent"}),
            json!({"q": "task 1"}),
        ];
        let mut non_empty = 0;
        for who in [0, 1] {
            for f in &filters {
                let user = w.users[who].clone();
                let filter: TaskFilter = serde_json::from_value(f.clone()).unwrap();
                let (want, newest) = rt.block_on(w.store.read(move |tx| my_tasks_reference(tx, &user, &filter))).unwrap();
                let got = rt.block_on(crate::perf_bench::my_tasks(&w, who, f.clone()));
                assert_eq!(task_ids(&got), want, "u{who} {f}");
                non_empty += usize::from(want.len() > 37);
                assert!(got.get("nextCursor").is_none(), "unpaged answers keep their shape");

                let mut seen: Vec<String> = Vec::new();
                let mut cursor: Option<String> = None;
                loop {
                    let mut q = f.clone();
                    q["limit"] = json!(37);
                    if let Some(c) = &cursor {
                        q["cursor"] = json!(c);
                    }
                    let page = rt.block_on(crate::perf_bench::my_tasks(&w, who, q));
                    let got = task_ids(&page);
                    let slice: Vec<String> = newest[seen.len()..(seen.len() + 37).min(newest.len())].iter().map(|(_, id)| id.clone()).collect();
                    let mut sorted_slice = got.clone();
                    sorted_slice.sort();
                    let mut expect = slice.clone();
                    expect.sort();
                    assert_eq!(sorted_slice, expect, "u{who} {f}: page after {}", seen.len());
                    let in_column_order: Vec<String> = want.iter().filter(|id| slice.contains(id)).cloned().collect();
                    assert_eq!(got, in_column_order, "u{who} {f}: a page is in column order");
                    seen.extend(got);
                    match page["nextCursor"].as_str() {
                        Some(c) => cursor = Some(c.to_string()),
                        None => break,
                    }
                }
                assert_eq!(seen.len(), want.len(), "u{who} {f}: the pages cover the whole result once");
            }
        }
        assert!(non_empty >= 8, "the fixture exercises several pages for many filters ({non_empty})");
        let bad = rt.block_on(async {
            let (u, store) = (w.users[0].clone(), w.store.clone());
            let f: TaskFilter = serde_json::from_value(json!({"cursor": "nonsense"})).unwrap();
            store.read(move |tx| org_tasks(tx, &u, "acme", &f)).await
        });
        assert_eq!(bad.unwrap_err().code, mini_contract::ErrorCode::InvalidInput);
    }
}
