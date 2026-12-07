//! Start a scoped handoff for one task. An outstanding offer does not alter the board's reviewer.

use super::{audit, conflict};
use crate::boardcfg::{self, ReviewWorkflow};
use crate::model::{MemberStatus, User};
use crate::perm::{self, Perm, Target};
use crate::store::{review_coverage::ReviewCoverage, Tx};
use crate::tasks::{self, TaskRow};
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

const COVERAGE_MS: i64 = 8 * 60 * 60 * 1000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OfferIn {
    to_user_id: String,
    request_id: String,
    workflow_revision: String,
    reviewed_task_revision: String,
}

fn task_scope(tx: &mut dyn Tx, user: &User, task_id: &str) -> MiniResult<(TaskRow, Target)> {
    let missing = || MiniError::not_found("Task review not found.");
    let task = tx.task_by_id(task_id)?.ok_or_else(missing)?;
    let project = task.project_id.as_ref().ok_or_else(missing)?;
    let target = Target::Project(project.clone());
    if !perm::can(tx, user, Perm::ReadTasks, &target)? {
        return Err(missing());
    }
    Ok((task, target))
}

fn workflow(tx: &mut dyn Tx, task: &TaskRow) -> MiniResult<Option<ReviewWorkflow>> {
    let cfg = boardcfg::load_board_config(tx, &task.org_id, &task.workspace_id, task.project_id.as_deref())?;
    Ok(cfg.review_workflow.filter(|rule| rule.require_exact_review && task.column_id == rule.review_column))
}

/// Retain the last acceptance even after coverage ends so its pre-handoff review
/// token cannot become current again. The grant never supplies project access.
pub(crate) struct ReviewBinding {
    pub offer_id: String,
    pub active_reviewer: Option<String>,
}

pub(crate) fn binding(tx: &mut dyn Tx, task: &TaskRow, workflow: Option<&ReviewWorkflow>) -> MiniResult<Option<ReviewBinding>> {
    let (Some(rule), Some(project)) = (workflow.filter(|rule| rule.require_exact_review), &task.project_id) else {
        return Ok(None);
    };
    let Some(row) = tx.latest_accepted_review_coverage(&task.id, &rule.revision)? else {
        return Ok(None);
    };
    let mut active_reviewer = None;
    if task.column_id == rule.review_column && row.status == "accepted" && row.expires_at > now_ms() {
        if let Some(recipient) = tx.user_by_id(&row.to_user)? {
            if tx.org_member(&task.org_id, &recipient.id)?.is_some_and(|m| m.status == MemberStatus::Active)
                && perm::can(tx, &recipient, Perm::WriteTasks, &Target::Project(project.clone()))? {
                active_reviewer = Some(recipient.id);
            }
        }
    }
    Ok(Some(ReviewBinding { offer_id: row.id, active_reviewer }))
}

fn can_offer(tx: &mut dyn Tx, user: &User, task: &TaskRow, target: &Target, rule: &ReviewWorkflow) -> MiniResult<bool> {
    Ok(tx.org_member(&task.org_id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active)
        && perm::can(tx, user, Perm::WriteTasks, target)?
        && (user.id == rule.reviewer_id || perm::can(tx, user, Perm::ManageProject, target)?))
}

fn view(row: &ReviewCoverage, now: i64) -> Value {
    let state = if row.expires_at <= now && matches!(row.status.as_str(), "offered" | "accepted") {
        "expired"
    } else {
        &row.status
    };
    json!({"id":row.id,"taskId":row.task_id,"offeredBy":row.from_user,"offeredTo":row.to_user,
        "workflowRevision":row.workflow_revision,"offeredAt":row.offered_at,"expiresAt":row.expires_at,"status":state})
}

pub fn read(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let (task, target) = task_scope(tx, user, id)?;
    let now = now_ms();
    let mut offer = None;
    if let Some(rule) = workflow(tx, &task)? {
        if let Some(row) = tx.open_review_coverage(id, &rule.revision, now)? {
            if user.id == row.from_user || user.id == row.to_user || user.id == rule.reviewer_id
                || perm::can(tx, user, Perm::ManageProject, &target)? {
                offer = Some(view(&row, now));
            }
        }
    }
    Ok(json!({"reviewCoverage":2,"offer":offer}))
}

fn valid_request_id(id: &str) -> bool {
    (16..=80).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Look up the sender's one immutable submission, including after the offer stops being active.
/// Only this response contains the sender's reviewed task proof; the ordinary offer view stays unchanged.
pub fn read_request(tx: &mut dyn Tx, user: &User, id: &str, request: &str) -> MiniResult<Value> {
    let (task, _) = task_scope(tx, user, id)?;
    let missing = || MiniError::not_found("Review coverage request not found.");
    if !valid_request_id(request) {
        return Err(missing());
    }
    let row = tx.review_coverage_by_request(id, &user.id, request)?.ok_or_else(missing)?;
    Ok(json!({"requestId":row.request_id,"reviewedTaskRevision":row.offered_task_revision,
        "offer":exact_view(tx, &task, &row, now_ms())?}))
}

pub fn offer(tx: &mut dyn Tx, user: &User, id: &str, body: OfferIn) -> MiniResult<Value> {
    let (task, target) = task_scope(tx, user, id)?;
    if !valid_request_id(&body.request_id) {
        return Err(MiniError::invalid("Provide a stable request ID for this offer."));
    }
    let now = now_ms();
    if let Some(row) = tx.review_coverage_by_request(id, &user.id, &body.request_id)? {
        if row.to_user != body.to_user_id || row.workflow_revision != body.workflow_revision
            || row.offered_task_revision != body.reviewed_task_revision {
            return Err(conflict("This request ID already identifies a different review offer."));
        }
        return Ok(json!({"offer":exact_view(tx, &task, &row, now)?,"created":false}));
    }
    let rule = workflow(tx, &task)?.ok_or_else(|| conflict("Choose a task in the board's exact Review workflow."))?;
    if !can_offer(tx, user, &task, &target, &rule)? {
        return Err(MiniError::forbidden("Only the designated reviewer or an active project manager can offer coverage."));
    }
    let snapshot = tasks::get_task(tx, user, id)?;
    if rule.revision != body.workflow_revision || snapshot["reviewedRevision"].as_str() != Some(&body.reviewed_task_revision) {
        return Err(conflict("The task or workflow changed. Review the current task before offering coverage."));
    }
    let invalid_recipient = || MiniError::invalid("Choose another active project member who can move this task.");
    if body.to_user_id == user.id || body.to_user_id == rule.reviewer_id {
        return Err(invalid_recipient());
    }
    let recipient = tx.user_by_id(&body.to_user_id)?.ok_or_else(invalid_recipient)?;
    if !tx.org_member(&task.org_id, &recipient.id)?.is_some_and(|m| m.status == MemberStatus::Active)
        || !perm::can(tx, &recipient, Perm::WriteTasks, &target)? {
        return Err(invalid_recipient());
    }
    if tx.open_review_coverage(id, &rule.revision, now)?.is_some() {
        return Err(conflict("This task already has a review coverage offer."));
    }
    let row = ReviewCoverage { id: new_id("cov"), task_id: task.id, from_user: user.id.clone(), to_user: recipient.id,
        request_id: body.request_id, workflow_revision: rule.revision, offered_task_revision: body.reviewed_task_revision,
        offered_at: now, expires_at: now.saturating_add(COVERAGE_MS), status: "offered".into(), accepted_task_revision: None };
    tx.insert_review_coverage(&row)?;
    audit(tx, Some(&task.org_id), Some(user), "task.review.coverage.offer", "task", id,
        json!({"offerId":row.id,"toUserId":row.to_user,"workflowRevision":row.workflow_revision}))?;
    Ok(json!({"offer":view(&row, now),"created":true}))
}

fn exact_view(tx: &mut dyn Tx, task: &TaskRow, row: &ReviewCoverage, now: i64) -> MiniResult<Value> {
    let mut current = view(row, now);
    if matches!(current["status"].as_str(), Some("offered" | "accepted"))
        && !workflow(tx, task)?.is_some_and(|rule| rule.revision == row.workflow_revision) {
        current["status"] = json!("invalidated");
    }
    Ok(current)
}

fn readable_offer(tx: &mut dyn Tx, user: &User, task: &str, offer: &str) -> MiniResult<(TaskRow, Target, ReviewCoverage)> {
    let (scope, target) = task_scope(tx, user, task)?;
    let missing = || MiniError::not_found("Review coverage offer not found.");
    let row = tx.review_coverage_by_id(task, offer)?.ok_or_else(missing)?;
    if user.id != row.from_user && user.id != row.to_user && !perm::can(tx, user, Perm::ManageProject, &target)? {
        return Err(missing());
    }
    Ok((scope, target, row))
}

pub fn read_exact(tx: &mut dyn Tx, user: &User, task: &str, offer: &str) -> MiniResult<Value> {
    let (scope, _, row) = readable_offer(tx, user, task, offer)?;
    Ok(json!({"offer":exact_view(tx, &scope, &row, now_ms())?}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AcceptIn { reviewed_task_revision: String }

pub fn accept(tx: &mut dyn Tx, user: &User, task: &str, offer: &str, body: AcceptIn) -> MiniResult<Value> {
    let (scope, target, mut row) = readable_offer(tx, user, task, offer)?;
    if row.to_user != user.id
        || !tx.org_member(&scope.org_id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active) {
        return Err(MiniError::forbidden("Only the active teammate named on this offer can accept it."));
    }
    perm::require(tx, user, Perm::WriteTasks, &target)?;
    if body.reviewed_task_revision.len() != 64 || !body.reviewed_task_revision.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(MiniError::invalid("Open the exact task before accepting this review offer."));
    }
    if let Some(accepted_revision) = &row.accepted_task_revision {
        if accepted_revision != &body.reviewed_task_revision {
            return Err(conflict("This offer was already accepted using a different review. Check the exact offer again."));
        }
        return Ok(json!({"offer":exact_view(tx, &scope, &row, now_ms())?,"changed":false}));
    }

    let stale = || conflict("The offer no longer matches the current task or workflow. Ask for a fresh review offer.");
    let rule = workflow(tx, &scope)?.filter(|r| r.revision == row.workflow_revision).ok_or_else(stale)?;
    if row.status != "offered" || row.expires_at <= now_ms() {
        return Err(stale());
    }
    let sender = tx.user_by_id(&row.from_user)?.ok_or_else(stale)?;
    if !can_offer(tx, &sender, &scope, &target, &rule)?
        || tasks::get_task(tx, &sender, task)?["reviewedRevision"].as_str() != Some(&row.offered_task_revision) {
        return Err(stale());
    }
    if tasks::get_task(tx, user, task)?["reviewedRevision"].as_str() != Some(&body.reviewed_task_revision) {
        return Err(conflict("The task changed in your review. Open the exact task and review it again."));
    }
    let now = now_ms();
    if !tx.open_review_coverage(task, &rule.revision, now)?.is_some_and(|r| r.id == row.id)
        || !tx.accept_review_coverage(task, offer, &body.reviewed_task_revision, now)? {
        return Err(stale());
    }
    row.status = "accepted".into();
    audit(tx, Some(&scope.org_id), Some(user), "task.review.coverage.accept", "task", task,
        json!({"offerId":row.id,"workflowRevision":row.workflow_revision}))?;
    Ok(json!({"offer":view(&row, now),"changed":true}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Disposition { Decline, Withdraw }

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DispositionIn { decision: Disposition }

pub fn disposition(tx: &mut dyn Tx, user: &User, task: &str, offer: &str, body: DispositionIn) -> MiniResult<Value> {
    let (scope, target, mut row) = readable_offer(tx, user, task, offer)?;
    perm::require(tx, user, Perm::WriteTasks, &target)?;
    let (status, action) = match body.decision {
        Disposition::Decline if row.to_user == user.id => ("declined", "task.review.coverage.decline"),
        Disposition::Withdraw if row.to_user != user.id
            && (row.from_user == user.id || perm::can(tx, user, Perm::ManageProject, &target)?) => {
            ("withdrawn", "task.review.coverage.withdraw")
        }
        _ => return Err(MiniError::forbidden("You cannot make this decision on the review offer.")),
    };
    let now = now_ms();
    if row.status == status {
        return Ok(json!({"offer":view(&row, now),"changed":false}));
    }
    let current = exact_view(tx, &scope, &row, now)?;
    if !(current["status"] == "offered" || (status == "withdrawn" && current["status"] == "accepted"))
        || !tx.finish_review_coverage(task, offer, status, now)? {
        return Err(conflict("This decision no longer applies. Check the exact offer again."));
    }
    row.status = status.into();
    audit(tx, Some(&scope.org_id), Some(user), action, "task", task,
        json!({"offerId":row.id,"workflowRevision":row.workflow_revision}))?;
    Ok(json!({"offer":view(&row, now),"changed":true}))
}
