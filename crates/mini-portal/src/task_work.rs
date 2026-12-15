//! A bot's task as work (docs/design/company-and-federation.md § 2): assigning a registered bot queues the task; its owner's
//! host claims it, the owner's Agent runs it and reports back. The work is portal state, moved only by compare-and-set along
//! [`TRANSITIONS`], only by the bot's owner, so two devices of one owner never run the same task. Events only wake the puller.

use super::{add_comment, audit, find_task, require, task_json, CommentIn, Names, Scope, TaskRow};
use crate::boardcfg;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;

/// The normal host gives each v2 claim a fresh, 24-hex nonce. A legacy device name alone
/// does not identify the attempt; do not attribute phase provenance to it.
pub(super) fn names_exact_attempt(host: &str) -> bool {
    host.strip_prefix("v2:")
        .and_then(|value| value.rsplit_once(':'))
        .is_some_and(|(device, nonce)| !device.is_empty() && nonce.len() == 24 && nonce.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// A claim (or a run) that has not moved or renewed for this long is taken to be dead: another of the owner's hosts may claim it
/// again. The claiming host renews it while its run goes on, waiting on approvals too (`renew`).
pub const RECLAIM_AFTER_MS: i64 = 15 * 60_000;
/// How deep lead bots may split work: a task, its subtask, and two more levels.
pub const MAX_SUBTASK_DEPTH: usize = 3;
const MAX_HOST: usize = 64;
/// The longest a host may defer queued work (its bot's runs per hour free up within the hour).
pub const MAX_DEFER_MS: i64 = 60 * 60_000;
/// The longest report that waits for its owner (a comment's length, which it becomes).
pub const MAX_HELD_REPORT: usize = 4000;
/// How long a report waits on the portal for its owner's yes.
pub const HELD_REPORT_TTL_MS: i64 = 7 * 24 * 3600 * 1000;
/// Most reports one sweep drops (the 30-second sweep takes the rest next time).
const EXPIRE_BATCH: usize = 200;

use WorkState::*;

/// Drop reports that waited longer than [`HELD_REPORT_TTL_MS`]: the text goes, and a task still waiting on that very report
/// fails as `report_expired` (its owner can queue it again). One indexed read of the rows it drops; nothing when none are due.
pub fn expire_held_reports(tx: &mut dyn Tx, now: i64) -> MiniResult<usize> {
    let due = tx.held_reports_before(now - HELD_REPORT_TTL_MS, EXPIRE_BATCH)?;
    for (task_id, run, hash) in &due {
        let held = HeldReport { run: run.clone(), hash: hash.clone() };
        let waiting = tx.task_by_id(task_id)?.filter(|t| t.work.as_ref().is_some_and(|w| w.state == WaitingOwner && w.wait == Some(WorkWait::Result) && w.held.as_ref() == Some(&held)));
        if let Some(t) = waiting {
            let w = t.work.clone().expect("checked above");
            let next = TaskWork { state: Failed, wait: None, held: None, error: Some(WorkError::ReportExpired), deferred_until: None, reported_phase_at: None, ..w };
            if tx.task_work_swap(&t.id, WaitingOwner, WorkFence::Held(&held), &next, now)? {
                let owner = t.assignee.as_ref().map(|a| a.owner().into_owned());
                let mut detail = json!({
                    "title": t.title, "assignee": t.assignee, "owner": owner, "from": WaitingOwner, "to": Failed, "error": WorkError::ReportExpired,
                    "workspaceId": t.workspace_id, "projectId": t.project_id,
                });
                super::mark_hidden_bot(tx, &t.org_id, &mut detail)?;
                tx.insert_audit(&AuditRow {
                    id: mini_contract::new_id("aud"),
                    org_id: Some(t.org_id.clone()),
                    actor_user_id: None,
                    actor_kind: "system".into(),
                    action: "task.work".into(),
                    target_kind: "task".into(),
                    target_id: t.id.clone(),
                    detail,
                    at: now,
                })?;
            }
        }
        tx.delete_held_report(task_id)?;
    }
    Ok(due.len())
}

/// Every move work may make. Leaving `claimed` or `running` is the claiming host's alone, except a stale claim, which any of
/// the owner's hosts may take back (`claimed`/`running` → `claimed` after [`RECLAIM_AFTER_MS`]).
pub const TRANSITIONS: &[(WorkState, WorkState)] = &[
    (Queued, Claimed),
    (Claimed, Running),
    (Claimed, WaitingOwner),
    (Claimed, Queued),
    (Claimed, Failed),
    (Running, Done),
    (Running, Failed),
    (Running, WaitingOwner),
    (WaitingOwner, Claimed),
    (WaitingOwner, Done),
    (WaitingOwner, Failed),
    (Failed, Queued),
    (Done, Queued),
];

pub fn allowed(from: WorkState, to: WorkState) -> bool {
    TRANSITIONS.contains(&(from, to))
}

/// The work a new assignee starts: a bot's task is queued, anyone else's has none.
pub fn starts(assignee: Option<&Address>) -> Option<TaskWork> {
    assignee.filter(|a| a.is_bot()).map(|_| TaskWork { state: Queued, wait: None, host: None, claimed_at: None, reported_phase_at: None, error: None, held: None, deferred_until: None })
}

/// A task's work as anyone who reads the board sees it: why it failed or waits is a code's fixed message, never free text.
pub fn json(w: &TaskWork) -> Value {
    let error = match (w.state, w.wait, w.error) {
        (Failed, _, e) => Some(e.unwrap_or(WorkError::RunFailed).message()),
        (WaitingOwner, Some(wait), _) => Some(wait.message()),
        _ => None,
    };
    json!({"state": w.state, "wait": w.wait, "host": w.host, "claimedAt": w.claimed_at, "error": error, "errorCode": w.error, "deferredUntil": w.deferred_until})
}

/// `as` on a request: one of the caller's own registered bots (a lead bot acting for its owner).
pub fn acting_bot(tx: &mut dyn Tx, user: &User, org_id: &str, a: &Address) -> MiniResult<Address> {
    a.require_local()?;
    if !a.is_bot() || a.owner() != user.id {
        return Err(MiniError::forbidden("You can act only as one of your own bots."));
    }
    tx.bot_member(org_id, a)?.ok_or_else(|| MiniError::invalid("That bot is not registered to take work."))?;
    Ok(a.clone())
}

/// How many parents a task has (0 for a task nobody split), counted up to one past the cap.
fn depth(tx: &mut dyn Tx, mut t: TaskRow) -> MiniResult<usize> {
    let mut n = 0;
    while let Some(p) = t.parent_id.clone() {
        n += 1;
        if n > MAX_SUBTASK_DEPTH {
            break;
        }
        match tx.task_by_id(&p)? {
            Some(parent) => t = parent,
            None => break,
        }
    }
    Ok(n)
}

/// The parent of a new subtask: in the org and readable, not too deep, and for a lead bot one it was given itself.
pub fn subtask_parent(tx: &mut dyn Tx, user: &User, org_id: &str, id: &str, lead: Option<&Address>) -> MiniResult<TaskRow> {
    let parent = find_task(tx, id).ok().filter(|p| p.org_id == org_id).ok_or_else(|| MiniError::invalid("The parent task is not in this organization."))?;
    require(tx, user, Perm::ReadTasks, &Scope::of_task(&parent))?;
    if lead.is_some_and(|l| parent.assignee.as_ref() != Some(l)) {
        return Err(MiniError::forbidden("A lead bot splits only a task it was given."));
    }
    if depth(tx, parent.clone())? + 1 > MAX_SUBTASK_DEPTH {
        return Err(MiniError::invalid(format!("Work can be split at most {MAX_SUBTASK_DEPTH} levels deep.")).with_detail(json!({"code": "subtask_depth"})));
    }
    // a lead bot splits no more work off a paused work order (Prompt 56); a person's subtask is queued and held
    if lead.is_some() {
        super::run_control::dispatch_gate(tx, &parent)?;
    }
    Ok(parent)
}

/// What a subtask takes from its parent: everyone who shaped the parent (its writers and its assigner) is a writer of the
/// subtask too, since its words come from the parent's. So a subtask of someone else's task is theirs as well, at every level,
/// and stays so when the parent is deleted (copied, not looked up).
pub fn inherited(parent: &TaskRow) -> impl Iterator<Item = Writer> + '_ {
    let assigner = parent.assigned_by.iter().map(|a| if parent.assigned_via { Writer::Via(a.owner().into_owned(), parent.assigned_app.clone()) } else { Writer::By(a.clone()) });
    parent.content_by.iter().cloned().chain(assigner)
}

/// Whose work a bot's task is, decided as it stands (docs/design/company-and-federation.md § 2, "One trust policy"): the least
/// trusted of whoever assigned it and everyone who wrote its title and notes. The owner and the owner's own bots are `owner`;
/// a person the bot's `accepts_from` covers is `trusted` (`team`: they and the owner are both members of the task's
/// workspace); anyone else, anyone remote, and an agent or app writing for someone (`via`) is `other`.
pub fn trust(tx: &mut dyn Tx, t: &TaskRow, member: Option<&BotMember>) -> MiniResult<Trust> {
    let Some(bot) = t.assignee.as_ref().filter(|a| a.is_bot() && a.is_local()) else { return Ok(Trust::Other) };
    let Some(by) = &t.assigned_by else { return Ok(Trust::Other) };
    // an assignment an agent or app made for someone is not their choice, as its words would not be theirs
    if t.content_by.is_empty() || t.assigned_via {
        return Ok(Trust::Other);
    }
    let mut worst = party(tx, t, bot, member, by)?;
    // a colleague's assignment starts nothing on its own while the org does not share bots (one made before it stopped)
    if by.owner() != bot.owner() && !crate::service::bots::shared_in(tx, &t.org_id)? {
        worst = Trust::Other;
    }
    for w in &t.content_by {
        worst = worst.and(match w {
            Writer::By(a) => party(tx, t, bot, member, a)?,
            Writer::Via(..) => Trust::Other,
        });
    }
    Ok(worst)
}

/// One person (or one of their bots) who assigned or wrote a task of `bot`'s.
fn party(tx: &mut dyn Tx, t: &TaskRow, bot: &Address, member: Option<&BotMember>, a: &Address) -> MiniResult<Trust> {
    if !a.is_local() {
        return Ok(Trust::Other);
    }
    if a.owner() == bot.owner() {
        return Ok(Trust::Owner);
    }
    let Some(m) = member else { return Ok(Trust::Other) };
    let who = a.owner();
    let active = |tx: &mut dyn Tx, id: &str| -> MiniResult<bool> { Ok(tx.org_member(&t.org_id, id)?.is_some_and(|m| m.status == MemberStatus::Active && m.role != OrgRole::Guest)) };
    let covered = match m.accepts_from {
        AcceptsFrom::Owner => false,
        AcceptsFrom::Org => active(tx, &who)?,
        AcceptsFrom::Team => {
            let in_ws = |tx: &mut dyn Tx, id: &str| -> MiniResult<bool> { Ok(tx.scope_member_role(MemberScope::Workspace, &t.workspace_id, id)?.is_some()) };
            active(tx, &who)? && in_ws(tx, &who)? && in_ws(tx, &bot.owner())?
        }
    };
    Ok(if covered { Trust::Trusted } else { Trust::Other })
}

/// One of the people (or agents, or apps) who shaped a bot's task, as the work source its owner's rules name
/// ([`PartySource`]), with the app's id for an app its owner's host named.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, serde::Serialize)]
pub struct Party {
    pub source: PartySource,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
}

impl Party {
    fn of(source: PartySource) -> Party {
        Party { source, app: None }
    }
}

/// Everyone who shaped a bot's task, as its owner's Agent applies the bot's rules to them (docs/design/company-and-federation.md
/// § 2, "One trust policy"; the decision is the Agent's, `workGate` in apps/agent/src/core/work.ts). The portal says who each
/// is, which only it knows: whether a person is the owner, a colleague the bot's `accepts_from` covers while the org shares
/// bots, or anyone else on the board; and which app wrote for someone. The assigner, then every writer of the title and notes
/// (a subtask's include its parent's, [`inherited`]); a writer who is the assigner counts once, as the assigner.
pub fn parties(tx: &mut dyn Tx, t: &TaskRow, member: Option<&BotMember>) -> MiniResult<Vec<Party>> {
    let Some(bot) = t.assignee.as_ref().filter(|a| a.is_bot() && a.is_local()) else { return Ok(vec![Party::of(PartySource::Unknown)]) };
    let Some(by) = &t.assigned_by else { return Ok(vec![Party::of(PartySource::Unknown)]) };
    let sharing = crate::service::bots::shared_in(tx, &t.org_id)?;
    let active = |tx: &mut dyn Tx, id: &str| -> MiniResult<bool> { Ok(tx.org_member(&t.org_id, id)?.is_some_and(|m| m.status == MemberStatus::Active && m.role != OrgRole::Guest)) };
    let mut out = BTreeSet::new();
    let owner = bot.owner().into_owned();
    // the assigner: the owner, a colleague (only while bots are shared, and only one the bot's accepts_from covers), anyone else
    let assigner = if !by.is_local() {
        Party::of(PartySource::Federated)
    } else if by.owner() == owner {
        Party::of(PartySource::Own)
    } else if sharing && member.is_some() && party(tx, t, bot, member, by)? == Trust::Trusted {
        Party::of(PartySource::Colleague)
    } else {
        Party::of(PartySource::Outside)
    };
    // an assignment an agent or app made is that app's (and, when it made it for someone else, theirs too)
    if t.assigned_via {
        out.insert(Party { source: PartySource::App, app: t.assigned_app.clone() });
        if assigner.source != PartySource::Own {
            out.insert(assigner);
        }
    } else {
        out.insert(assigner);
    }
    if t.content_by.is_empty() {
        out.insert(Party::of(PartySource::Unknown));
    }
    let assigner_id = by.owner().into_owned();
    for w in &t.content_by {
        let who = match w {
            Writer::By(a) if !a.is_local() => {
                out.insert(Party::of(PartySource::Federated));
                continue;
            }
            Writer::By(a) => a.owner().into_owned(),
            Writer::Via(user, app) => {
                out.insert(Party { source: PartySource::App, app: app.clone() });
                user.clone()
            }
        };
        if who == owner || (who == assigner_id && by.is_local()) {
            continue;
        }
        out.insert(Party::of(if !who.is_empty() && active(tx, &who)? { PartySource::Teammate } else { PartySource::Outside }));
    }
    Ok(out.into_iter().collect())
}

/// The caller's own bot task, or `not_found` (the work of someone else's bot is not theirs to see or move).
fn own_bot_task(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<TaskRow> {
    let t = find_task(tx, id)?;
    require(tx, user, Perm::ReadTasks, &Scope::of_task(&t))?;
    match &t.assignee {
        Some(a) if a.is_bot() && a.is_local() && a.owner() == user.id => Ok(t),
        _ => Err(MiniError::not_found("That task is not assigned to one of your bots.")),
    }
}

/// What the owner's Agent needs to run one task: the task, the bot's registration and whether its work starts on its own.
fn work_view(tx: &mut dyn Tx, user: &User, t: &TaskRow, names: &mut Names) -> MiniResult<Value> {
    let sc = Scope::of_task(t);
    let cfg = boardcfg::load_board_config(tx, &sc.org_id, &sc.workspace_id, sc.project_id.as_deref())?;
    let count = tx.task_comments(&t.id)?.len() as i64;
    let member = match &t.assignee {
        Some(a) => tx.bot_member(&t.org_id, a)?,
        None => None,
    };
    let trust = trust(tx, t, member.as_ref())?;
    let assigner = match &t.assigned_by {
        Some(a) => names.user(tx, &a.owner())?["name"].clone(),
        None => Value::Null,
    };
    let parties = parties(tx, t, member.as_ref())?;
    let mut v = task_json(tx, user, names, t, count, &cfg.fields)?;
    v["trust"] = json!(trust);
    v["parties"] = json!(parties);
    v["sharedBots"] = json!(crate::service::bots::shared_in(tx, &t.org_id)?);
    // which report waits, and its text, for the owner's devices only (the board sees that one waits, not which or what)
    if let Some(h) = t.work.as_ref().and_then(|w| w.held.as_ref()) {
        v["work"]["held"] = json!({"run": h.run, "hash": h.hash});
        if let Some(body) = tx.held_report_text(&t.id, &h.run, &h.hash)? {
            v["work"]["held"]["body"] = json!(body);
        }
    }
    v["writers"] = json!(t.content_by.iter().map(ToString::to_string).collect::<Vec<_>>());
    v["assignedByName"] = assigner;
    v["depth"] = json!(depth(tx, t.clone())?);
    v["bot"] = match member {
        Some(m) => json!({"address": m.address, "name": m.name, "role": m.role, "acceptsFrom": m.accepts_from, "workspaceId": m.workspace_id}),
        None => Value::Null,
    };
    // the board's columns, so a finished run can move the task to review
    v["columns"] = json!(cfg.columns);
    Ok(v)
}

/// `GET /tasks/{id}/work`: one of the caller's bot tasks, as their Agent runs it.
pub fn get(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let t = own_bot_task(tx, user, id)?;
    let mut names = Names::default();
    Ok(json!({"task": work_view(tx, user, &t, &mut names)?}))
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct WorkQuery {
    /// Only `me`: work is listed for its owner.
    pub owner: Option<String>,
}

/// `GET /orgs/{org}/work?owner=me`: the caller's bots' tasks whose work is not done, oldest first.
pub fn list(tx: &mut dyn Tx, user: &User, org_key: &str, q: &WorkQuery) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    if q.owner.as_deref().is_some_and(|o| o != "me" && o != user.id) {
        return Err(MiniError::forbidden("Work is listed for its owner only (owner=me)."));
    }
    let mut names = Names::default();
    let mut out = Vec::new();
    for t in tx.work_for_owner(&org.id, &user.id)? {
        if perm::can(tx, user, Perm::ReadTasks, &Scope::of_task(&t).target())? {
            out.push(work_view(tx, user, &t, &mut names)?);
        }
    }
    Ok(json!({"tasks": out}))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkIn {
    pub from: WorkState,
    pub to: WorkState,
    /// The host doing this: it holds the claim from `claimed` until the work leaves `running`.
    pub host: String,
    /// For `waiting_owner`: what it waits for (default `start`).
    #[serde(default)]
    pub wait: Option<WorkWait>,
    /// For `failed`: why, as a code (default `run_failed`). Its message is fixed: what went wrong in detail stays with the owner.
    #[serde(default)]
    pub code: Option<WorkError>,
    /// Free text an older client sends as `error`: never stored, since every board reader would see it.
    #[serde(default, rename = "error")]
    pub _error: Option<serde::de::IgnoredAny>,
    /// For `done`: the bot's report, posted on the task as the bot in the same step, so it lands only if the move does (the
    /// claim, or the held report, is this one). For `waiting_owner` with `wait: result`: the report that waits, kept for the
    /// owner's devices only (its hash must be `reportHash`), so any of them shows, edits and posts it.
    #[serde(default)]
    pub report: Option<ReportIn>,
    /// The run whose report waits (`→ waiting_owner` with `wait: result`), or is let go (`waiting_owner → done`).
    #[serde(default)]
    pub run: Option<String>,
    /// A hash of that report's text (hex), with `run`.
    #[serde(default)]
    pub report_hash: Option<String>,
    /// For `→ queued`: no host claims it before this time (unix ms; one more than an hour away counts as an hour, a host's clock
    /// may run ahead). A host gives work back so when its bot is over its runs per hour, so no host takes it again at once.
    #[serde(default)]
    pub defer_until: Option<i64>,
}

/// `run` and `reportHash` of a request, as a held report.
fn held_of(input: &WorkIn) -> MiniResult<Option<HeldReport>> {
    match (input.run.as_deref().map(str::trim), input.report_hash.as_deref().map(str::trim)) {
        (None, None) => Ok(None),
        (Some(run), Some(hash))
            if (1..=MAX_HOST).contains(&run.len())
                && run.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | ':'))
                && (16..=128).contains(&hash.len())
                && hash.chars().all(|c| c.is_ascii_hexdigit()) =>
        {
            Ok(Some(HeldReport { run: run.to_string(), hash: hash.to_ascii_lowercase() }))
        }
        _ => Err(MiniError::invalid("run is an id and reportHash a hex hash, sent together.")),
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct ReportIn {
    pub body: String,
    /// The bot's name, shown with the comment.
    #[serde(default)]
    pub via: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RenewIn {
    pub host: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeclineReportIn {
    pub host: String,
    pub run: String,
    pub report_hash: String,
}

/// New clients use a separate route: an older Portal must not treat an exact decline as an unguarded one.
pub fn decline_report(tx: &mut dyn Tx, user: &User, id: &str, input: DeclineReportIn) -> MiniResult<Value> {
    transition(tx, user, id, WorkIn {
        from: WaitingOwner,
        to: Failed,
        host: input.host,
        wait: None,
        code: Some(WorkError::Declined),
        _error: None,
        report: None,
        run: Some(input.run),
        report_hash: Some(input.report_hash),
        defer_until: None,
    })
}

fn valid_host(host: &str) -> MiniResult<&str> {
    let host = host.trim();
    if host.is_empty() || host.len() > MAX_HOST || !host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | ':')) {
        return Err(MiniError::invalid(format!("host is 1–{MAX_HOST} letters, digits and _ - . :")));
    }
    Ok(host)
}

/// `POST /tasks/{id}/work/renew {host}`: the claiming host says its run goes on, so the claim is not taken back as stale. Not
/// a move: no event, no audit row, the task is not changed. `409 work_changed` when `host` no longer holds the work, which
/// tells it to stop.
pub fn renew(tx: &mut dyn Tx, user: &User, id: &str, input: RenewIn) -> MiniResult<Value> {
    let t = own_bot_task(tx, user, id)?;
    let host = valid_host(&input.host)?;
    let now = now_ms();
    // v2 identities name one attempt. An expired attempt cannot revive itself,
    // even if a replacement is still waiting to claim the task.
    if host.starts_with("v2:") && t.work.as_ref().and_then(|w| w.claimed_at).unwrap_or(0) < now - RECLAIM_AFTER_MS {
        return Err(conflict(&t, "This attempt expired. Claim the work again."));
    }
    if !tx.task_work_renew(&t.id, host, now)? {
        return Err(conflict(&t, "This host no longer holds the work."));
    }
    Ok(json!({"claimedAt": now}))
}

/// Who else hears that a bot's work on a subtask ended: whoever assigned its parent, when the person the parent was given to
/// handed this part to their own bot (a manager gives a report a task, the report gives part of it to a bot). Work reports
/// up the chain one level at a time, only along it (a subtask someone else split from the task tells its assigner nothing),
/// never to the one who made the move or the subtask's own assigner (told already), and only to someone who can read the
/// subtask.
fn handed_down_by(tx: &mut dyn Tx, user: &User, t: &TaskRow) -> MiniResult<Option<String>> {
    let Some(parent) = t.parent_id.as_deref().map(|p| tx.task_by_id(p)).transpose()?.flatten() else { return Ok(None) };
    let (Some(up), Some(given_to), Some(handed_by)) = (parent.assigned_by.as_ref(), parent.assignee.as_ref(), t.assigned_by.as_ref()) else {
        return Ok(None);
    };
    // the parent was given to a person (a lead bot's own split reports to its assigner on the lead's task, not per part)
    if !up.is_local() || up.is_bot() || given_to.is_bot() || !given_to.is_local() || !handed_by.is_local() || given_to.owner() != handed_by.owner() {
        return Ok(None);
    }
    let up = up.owner().into_owned();
    if up == user.id || up == handed_by.owner() {
        return Ok(None);
    }
    let Some(person) = tx.user_by_id(&up)? else { return Ok(None) };
    Ok(perm::can(tx, &person, Perm::ReadTasks, &Scope::of_task(t).target())?.then_some(up))
}

fn conflict(t: &TaskRow, why: &str) -> MiniError {
    MiniError::new(ErrorCode::Conflict, why.to_string())
        .with_detail(json!({"code": "work_changed", "work": t.work.as_ref().map(json)}))
}

/// `POST /tasks/{id}/work {from, to, host, wait?, error?}`: one compare-and-set along [`TRANSITIONS`], by the bot's owner.
/// `from` must be the state the task is in now. Leaving `claimed`/`running` needs the claiming `host`, unless the claim is
/// stale and the move takes it back (`→ claimed`). The assigner is told when the work is done, failed or waits.
pub fn transition(tx: &mut dyn Tx, user: &User, id: &str, input: WorkIn) -> MiniResult<Value> {
    let t = own_bot_task(tx, user, id)?;
    let host = valid_host(&input.host)?;
    let holds = input.to == WaitingOwner && input.wait == Some(WorkWait::Result);
    if input.report.is_some() && input.to != Done && !holds {
        return Err(MiniError::invalid("A report goes with the move to done, or waits with the move to waiting_owner (wait: result)."));
    }
    let now = now_ms();
    let deferred_until = match input.defer_until {
        None => None,
        Some(_) if input.to != Queued => return Err(MiniError::invalid("Only queued work is deferred.")),
        Some(t) if t <= now => None,
        Some(t) => Some(t.min(now + MAX_DEFER_MS)),
    };
    let cur = t.work.clone().ok_or_else(|| conflict(&t, "This task has no work to move."))?;
    if cur.state != input.from {
        return Err(conflict(&t, "The work moved meanwhile."));
    }
    let reclaim = matches!(input.from, Claimed | Running) && input.to == Claimed;
    if matches!(input.from, Claimed | Running) && host.starts_with("v2:") {
        if reclaim && cur.host.as_deref() == Some(host) {
            return Err(conflict(&t, "A new claim needs a new attempt id."));
        }
        if !reclaim && cur.claimed_at.unwrap_or(0) < now - RECLAIM_AFTER_MS {
            return Err(conflict(&t, "This attempt expired. Claim the work again."));
        }
    }
    if !reclaim && !allowed(input.from, input.to) {
        return Err(MiniError::invalid(format!("Work cannot go from {} to {}.", input.from, input.to)));
    }
    // a claim, or taking back a stale one, is new dispatch: a paused work order has none (Prompt 56)
    if input.to == Claimed {
        super::run_control::dispatch_gate(tx, &t)?;
    }
    // Work does not start while a task it depends on is unfinished: not claimed from the queue, not started by the owner,
    // not run. It is not started for anyone when the blocker is done either; the next pull or the owner's start does that.
    let starts = matches!((input.from, input.to), (Queued, Claimed) | (Claimed, Running))
        || (input.from == WaitingOwner && input.to == Claimed && cur.wait == Some(WorkWait::Start));
    if starts {
        let (_, blocked, blockers) = super::dependency_details(tx, user, &t)?;
        if blocked {
            return Err(MiniError::new(ErrorCode::Conflict, "This task is blocked by unfinished dependencies.")
                .with_detail(json!({"reason": "blocked_by_dependencies", "blockers": blockers})));
        }
    }
    let wait = (input.to == WaitingOwner).then(|| input.wait.unwrap_or(WorkWait::Start));
    let named = held_of(&input)?;
    // A report waits under the run that wrote it. A decision that names a report applies only to that revision.
    let releasing = cur.wait == Some(WorkWait::Result) && input.to == Done;
    let exact_decline = input.from == WaitingOwner && input.to == Failed && input.code == Some(WorkError::Declined) && named.is_some();
    let decides_held = releasing || exact_decline;
    if releasing && named.is_none() {
        return Err(MiniError::invalid("A waiting report is let go by naming its run and reportHash."));
    }
    let held = match wait {
        Some(WorkWait::Result) => Some(named.clone().ok_or_else(|| MiniError::invalid("A report that waits names its run and reportHash."))?),
        _ => None,
    };
    // the text of a report that waits is checked against the hash it waits under, and is at most a comment's length
    let held_text = match (&held, input.report.as_ref().filter(|_| holds)) {
        (Some(h), Some(r)) => {
            // counted as stored (the hash is of the whole text): spaces around a short text still count
            if r.body.trim().is_empty() || r.body.chars().count() > MAX_HELD_REPORT {
                return Err(MiniError::invalid(format!("A report is 1–{MAX_HELD_REPORT} characters.")));
            }
            if hex::encode(<sha2::Sha256 as sha2::Digest>::digest(r.body.as_bytes())) != h.hash {
                return Err(MiniError::invalid("reportHash is not the hash of the report that waits."));
            }
            Some(r.body.clone())
        }
        _ => None,
    };
    let fence = if reclaim {
        WorkFence::StaleBefore(now - RECLAIM_AFTER_MS)
    } else if matches!(input.from, Claimed | Running) {
        WorkFence::Host(host)
    } else if let (true, Some(n)) = (decides_held, named.as_ref()) {
        WorkFence::Held(n)
    } else if input.from == Queued {
        // deferred work is not claimed before its time, by any host
        WorkFence::ReadyAt(now)
    } else {
        WorkFence::Any
    };
    // Only a worker holding the exact current attempt can report one of these phases.
    // Claims, requeues and other transitions retire the old phase instead of carrying it.
    let reported_phase_at = (matches!(input.to, Running | WaitingOwner)
        && matches!(fence, WorkFence::Host(exact) if names_exact_attempt(exact))).then_some(now);
    let next = TaskWork {
        reported_phase_at,
        held,
        deferred_until,
        state: input.to,
        wait,
        // a claim names its host from `claimed` on; queued work belongs to no host
        host: (input.to != Queued).then(|| host.to_string()),
        // a claim's age counts from its last sign of life: being claimed, or its run starting
        claimed_at: match input.to {
            Claimed | Running => Some(now),
            Queued => None,
            _ => cur.claimed_at.or(Some(now)),
        },
        error: (input.to == Failed).then(|| input.code.unwrap_or(WorkError::RunFailed)),
    };
    if !tx.task_work_swap(&t.id, input.from, fence, &next, now)? {
        let fresh = find_task(tx, &t.id)?;
        let why = if reclaim {
            "Another host holds this work, and its claim is not stale yet."
        } else if decides_held {
            "That is not the report waiting here: it was turned down, or another run's report replaced it."
        } else if input.from == Queued && fresh.work.as_ref().and_then(|w| w.deferred_until).is_some_and(|t| t > now) {
            "This work is deferred: no host takes it before its time."
        } else {
            "Another host holds this work, or it moved meanwhile."
        };
        return Err(conflict(&fresh, why));
    }
    let bot = t.assignee.clone().expect("own_bot_task checked the assignee");
    // the text of the report waiting now, or none: one let go, turned down or replaced is gone from the portal
    match (&next.held, held_text) {
        (Some(h), Some(body)) => tx.put_held_report(&t.id, &h.run, &h.hash, &body, now)?,
        (Some(_), None) => tx.delete_held_report(&t.id)?,
        (None, _) => tx.delete_held_report(&t.id)?,
    }
    // in the same transaction: a report that cannot be posted undoes the move
    if let Some(r) = input.report.filter(|_| input.to == Done) {
        add_comment(tx, user, &t.id, CommentIn { body: r.body, via: r.via, from: Some(bot.clone()) })?;
    }
    if matches!(input.to, Done | Failed | WaitingOwner) {
        if let Some(by) = t.assigned_by.as_ref().filter(|by| by.is_local() && by.owner() != user.id) {
            tx.notification_put(&t.org_id, NotificationAbout::TaskWork { task: &t.id, assignee: &bot, state: input.to }, &by.owner(), &user.id, &t.title)?;
        }
    }
    if matches!(input.to, Done | Failed) {
        if let Some(up) = handed_down_by(tx, user, &t)? {
            tx.notification_put(&t.org_id, NotificationAbout::TaskWork { task: &t.id, assignee: &bot, state: input.to }, &up, &user.id, &t.title)?;
        }
    }
    let owner = bot.owner().into_owned();
    let label = super::event_label(tx, &t)?;
    audit(
        tx,
        &t.org_id,
        user,
        None,
        "task.work",
        "task",
        &t.id,
        json!({
            "title": t.title, "assignee": bot, "assigneeLabel": label, "owner": owner,
            "from": input.from, "to": input.to, "wait": next.wait, "host": next.host, "error": next.error,
            // the host that made the move, so a host's router can tell its own give-backs from work queued for it
            "byHost": host, "deferredUntil": next.deferred_until,
            "workspaceId": t.workspace_id, "projectId": t.project_id,
        }),
    )?;
    let t = find_task(tx, &t.id)?;
    let mut names = Names::default();
    Ok(json!({"task": work_view(tx, user, &t, &mut names)?}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_transition_table_is_the_work_life_cycle() {
        // forward through a run, and the owner's ways back in
        for (a, b) in [(Queued, Claimed), (Claimed, Running), (Running, Done), (Running, WaitingOwner), (WaitingOwner, Claimed), (Failed, Queued)] {
            assert!(allowed(a, b), "{a} -> {b}");
        }
        // never skipping the claim, never leaving done or failed except back to the queue, never rerunning in place
        for (a, b) in [(Queued, Running), (Queued, Done), (Done, Running), (Failed, Running), (Running, Queued), (Done, Failed), (Running, Running)] {
            assert!(!allowed(a, b), "{a} -> {b}");
        }
        assert!(TRANSITIONS.iter().all(|(a, b)| a != b), "no state moves to itself");
    }

    #[test]
    fn only_a_bot_assignee_starts_work() {
        assert_eq!(starts(Address::bot("u", "b").as_ref()).map(|w| w.state), Some(Queued));
        assert!(starts(Address::user("u").as_ref()).is_none());
        assert!(starts(None).is_none());
    }
}
