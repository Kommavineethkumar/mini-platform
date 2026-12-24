//! "Recently deleted": a task a team deleted is kept for 30 days with its comments, and whoever may change the board can bring
//! it back (docs/design/shared-history.md § Board; docs/PORTAL_API.md § Deleted tasks).
//!
//! Not kept, so not brought back: inbox rows, a bot's held report, and the records of agent runs and reviews.
use super::*;
use crate::store::deleted_tasks::{DeletedTask, Kept};

pub const KEEP_MS: i64 = 30 * 24 * 60 * 60 * 1000;
/// The most of one board's deleted tasks that are kept: the newest.
pub const KEEP_PER_BOARD: usize = 200;

/// Keeps `t` as it is, before its row goes. Returns until when.
pub(super) fn keep(tx: &mut Tx<'_>, user: &User, t: &TaskRow, now: i64) -> MiniResult<i64> {
    let body = tx.task_whole(&t.id)?;
    let row = DeletedTask {
        task_id: t.id.clone(),
        board_id: t.board_id.clone(),
        title: t.title.clone(),
        column_id: t.column_id.clone(),
        created_by: t.created_by.clone(),
        comments: body["comments"].as_array().map_or(0, |c| c.len() as i64),
        deleted_by: user.id.clone(),
        deleted_at: now,
    };
    tx.keep_deleted_task(&row, &body)?;
    tx.trim_deleted_tasks(&t.board_id, KEEP_PER_BOARD)?;
    Ok(now + KEEP_MS)
}

/// The deleted task and its board as it is now, for somebody who may change that board. To anyone else there is no such task.
fn find_deleted(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<(DeletedTask, Scope)> {
    let gone = || MiniError::not_found("That deleted task is no longer kept.");
    let d = tx.deleted_task(id, now_ms() - KEEP_MS)?.ok_or_else(gone)?;
    let b = tx.board_by_id(&d.board_id)?.ok_or_else(gone)?;
    let sc = Scope { org_id: b.org_id, workspace_id: b.workspace_id, project_id: b.project_id, key: b.key };
    if !perm::can(tx, user, Perm::ReadTasks, &sc.target())? {
        return Err(gone());
    }
    require(tx, user, Perm::WriteTasks, &sc)?;
    Ok((d, sc))
}

/// `GET …/board/deleted`: what was deleted from this board in the last 30 days, newest first.
pub fn list(tx: &mut Tx<'_>, user: &User, scope: &ScopeRef) -> MiniResult<Value> {
    let sc = resolve(tx, scope)?;
    require(tx, user, Perm::WriteTasks, &sc)?;
    let board = board_or_default(tx, &sc)?;
    let manages = can_manage_workspace(tx, user, &sc)?;
    let mut names = Names::default();
    let mut out = Vec::new();
    for d in tx.deleted_tasks(&board.id, now_ms() - KEEP_MS)? {
        let by = names.user(tx, &d.deleted_by)?;
        out.push(json!({
            "id": d.task_id, "title": d.title, "comments": d.comments, "deletedAt": d.deleted_at, "deletedBy": by,
            "column": board.columns.iter().find(|c| c.id == d.column_id).map(|c| &c.name),
            "canForget": manages || d.created_by == user.id,
        }));
    }
    Ok(json!({"tasks": out, "days": KEEP_MS / 86_400_000}))
}

/// `DELETE /tasks/{id}/deleted`: for good. Whoever may delete the task may do this.
pub fn forget(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let (d, sc) = find_deleted(tx, user, id)?;
    if d.created_by != user.id && !can_manage_workspace(tx, user, &sc)? {
        return Err(MiniError::forbidden("Only the person who created this task or a workspace admin can delete it for good."));
    }
    tx.drop_deleted_task(id)?;
    audit(tx, &sc.org_id, user, None, "task.forget", "task", id, json!({"title": d.title, "workspaceId": sc.workspace_id, "projectId": sc.project_id}))?;
    Ok(json!({"ok": true}))
}

/// `POST /tasks/{id}/restore`: the task as it was, with its comments, where it was. What it pointed at comes back with it only
/// where that is still there. A bot does not start on it again by itself: work it had not finished reads as stopped.
pub fn restore(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let (d, sc) = find_deleted(tx, user, id)?;
    if tx.task_by_id(id)?.is_some() {
        tx.drop_deleted_task(id)?;
        return Err(conflict("That task is already back."));
    }
    let body = tx.deleted_task_body(id)?.unwrap_or_default();
    let (board, cfg) = ensure_board(tx, &sc)?;
    let mut row = body["task"].as_object().cloned().ok_or_else(|| MiniError::internal("a deleted task has no row"))?;
    let column = board.columns.iter().find(|c| c.id == d.column_id).or(board.columns.first()).map(|c| c.id.clone()).unwrap_or_default();
    let (count, end) = tx.board_task_stats(&board.id, &column)?;
    if count >= MAX_TASKS_PER_BOARD {
        return Err(conflict(format!("This board is full ({MAX_TASKS_PER_BOARD} tasks). Delete finished tasks first.")));
    }
    let text = |row: &Map<String, Value>, k: &str| row.get(k).and_then(Value::as_str).map(String::from);
    let position = if column == d.column_id { row.get("position").and_then(Value::as_i64).unwrap_or(end).clamp(0, end) } else { end };
    let milestone = validate_milestone(tx, &sc, text(&row, "milestone_id")).unwrap_or_default();
    let parent = match text(&row, "parent_task_id") {
        Some(p) => tx.task_by_id(&p)?.filter(|p| p.org_id == sc.org_id),
        None => None,
    };
    let (parent, above) = match parent {
        Some(p) => match work::depth(tx, p.clone())? + 1 {
            n if n <= work::MAX_SUBTASK_DEPTH => (Some(p.id), n),
            _ => (None, 0),
        },
        None => (None, 0),
    };
    for (key, value) in [
        ("board_id", json!(board.id)), ("org_id", json!(sc.org_id)), ("workspace_id", json!(sc.workspace_id)), ("project_id", json!(sc.project_id)),
        ("column_id", json!(column)), ("position", json!(position)), ("milestone_id", json!(milestone)), ("parent_task_id", json!(parent)),
        ("updated_at", json!(now_ms())), ("updated_by", json!(user.id)),
        // no host works on it any more, and a report it held for its owner is gone
        ("work_wait", Value::Null), ("claimed_by_host", Value::Null), ("claimed_at", Value::Null),
        ("held_run", Value::Null), ("held_hash", Value::Null), ("deferred_until", Value::Null),
    ] {
        row.insert(key.into(), value);
    }
    if text(&row, "work_state").is_some_and(|s| s != WorkState::Done.as_str() && s != WorkState::Failed.as_str()) {
        row.insert("work_state".into(), json!(WorkState::Failed.as_str()));
        row.insert("work_error".into(), json!(WorkError::RunStopped.as_str()));
    }
    // room for it where it was
    for (other, col, at, _) in tx.task_positions_for_board(&board.id)? {
        if col == column && at >= position {
            tx.set_task_position(&other, &column, at + 1)?;
        }
    }
    tx.insert_kept(Kept::Task, &row)?;
    compact(tx, &board, &column)?;
    let rows = |k: &str| body[k].as_array().into_iter().flatten().filter_map(Value::as_object).cloned().collect::<Vec<_>>();
    // Only a manager resumes a paused work order, so bringing its task back does not.
    for (key, what) in [("comments", Kept::Comment), ("replies", Kept::Reply), ("pause", Kept::Pause)] {
        for r in rows(key) {
            tx.insert_kept(what, &r)?;
        }
    }
    for r in rows("reactions") {
        if tx.user_by_id(&text(&r, "user_id").unwrap_or_default())?.is_some() {
            tx.insert_kept(Kept::Reaction, &r)?;
        }
    }
    for r in rows("needs").into_iter().chain(rows("blocks")) {
        link_again(tx, &sc, &r)?;
    }
    for child in rows("children").iter().filter_map(|r| text(r, "id")) {
        let Some(c) = tx.task_by_id(&child)?.filter(|c| c.parent_id.is_none() && c.org_id == sc.org_id) else { continue };
        // split further since, it could go too deep, or round in a circle
        if above < work::MAX_SUBTASK_DEPTH && !tx.task_delete_links(&c.id)?.iter().any(|(side, _)| side == "parent-of") {
            tx.set_task_parent(&c.id, id)?;
        }
    }
    tx.drop_deleted_task(id)?;
    let t = find_task(tx, id)?;
    let label = event_label(tx, &t)?;
    audit(
        tx, &t.org_id, user, None, "task.restore", "task", &t.id,
        json!({
            "title": t.title, "column": column_name(&board, &t.column_id), "workspaceId": t.workspace_id, "projectId": t.project_id,
            "assignee": t.assignee, "assigneeLabel": label, "parentId": t.parent_id, "fields": boardcfg::values_out(&cfg.fields, &t.fields),
        }),
    )?;
    let comments = tx.task_comment_count(&t.id)?;
    Ok(json!({"task": task_json(tx, user, &mut Names::default(), &t, comments, &cfg.fields)?}))
}

/// One "waits on" link, where both tasks are there and it closes no circle.
fn link_again(tx: &mut Tx<'_>, sc: &Scope, r: &Map<String, Value>) -> MiniResult<()> {
    let text = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or_default();
    let (task, on, by) = (text("task_id"), text("depends_on_task_id"), text("created_by"));
    for id in [task, on] {
        if tx.task_by_id(id)?.is_none_or(|t| t.org_id != sc.org_id) {
            return Ok(());
        }
    }
    if tx.user_by_id(by)?.is_none()
        || tx.task_dependency_count(task)? >= MAX_DEPENDENCIES_PER_TASK as i64
        || dependency_cycle(tx, &sc.org_id, task, on)?
    {
        return Ok(());
    }
    tx.insert_task_dependency(task, on, by, r.get("created_at").and_then(Value::as_i64).unwrap_or_else(now_ms))
}

/// The sweep's part: what is past its 30 days goes.
pub fn expire(tx: &mut Tx<'_>, now: i64) -> MiniResult<u64> {
    tx.drop_deleted_tasks_before(now - KEEP_MS)
}
