//! What the caller gave teammates, or asked them to look at, and still waits for: `GET /orgs/{o}/tasks/given`, the inbox's
//! "Waiting on others".
use super::*;

/// The most tasks an answer holds; how many of the caller's are read at a time, and at most, to find them.
const MAX_GIVEN: usize = 100;
const PAGE: usize = 300;
const LOOKED_THROUGH: usize = 3000;
/// The newest comments a task comes with: enough to tell what its holder last said and whether the caller asked.
const TALK: usize = 20;

/// Tasks the caller themselves gave to another person that are not done, newest first; `more` when older ones are left out. `given` says when, and holds what was
/// said on the task since; what that means (taken, asked) is read from the words, as everywhere (`ui/briefs/src/handover.ts`).
/// `looks` are the open tasks they asked a person to look at ("Ready for review."), until that person says "Looks good" or sends it back; `holder` is who was asked.
pub fn given(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut q = crate::store::OrgTaskQuery { given_by: Some(format!("user:{}", user.id)), limit: Some(PAGE), ..Default::default() };
    let (mut names, mut boards) = (Names::default(), HashMap::<String, Option<BoardConfig>>::new());
    let (mut out, mut page, mut read) = (Vec::new(), Vec::new().into_iter(), 0);
    let more = loop {
        // Most of what somebody gave over the years is done: the next page is read until the answer is full.
        let Some(t): Option<TaskRow> = page.next() else {
            if read % PAGE != 0 || read >= LOOKED_THROUGH {
                break read >= LOOKED_THROUGH;
            }
            let next = tx.tasks_for_org_query(&org.id, &q)?;
            if next.is_empty() {
                break false;
            }
            read += next.len();
            q.after = next.last().map(|t| (t.created_at, t.id.clone()));
            page = next.into_iter();
            continue;
        };
        let Some(Address::User { id: holder, host: None }) = t.assignee.clone() else { continue };
        if !open(tx, user, &mut boards, &t)? {
            continue;
        }
        if out.len() == MAX_GIVEN {
            break true;
        }
        let at = tx.task_given_at(&t.id, &holder)?;
        out.push(with(tx, user, &mut names, &t, &holder, at)?);
    };
    let mut looks = Vec::new();
    for (task, who, at) in tx.looks_asked(&org.id, &user.id, &LOOKED, MAX_GIVEN)? {
        let t = find_task(tx, &task)?;
        if open(tx, user, &mut boards, &t)? {
            looks.push(with(tx, user, &mut names, &t, &who, Some(at))?);
        }
    }
    Ok(json!({"tasks": out, "more": more, "looks": looks}))
}

/// Not done, and on a board the caller can read. `boards` holds None for one they no longer can.
fn open(tx: &mut Tx<'_>, user: &User, boards: &mut HashMap<String, Option<BoardConfig>>, t: &TaskRow) -> MiniResult<bool> {
    let sc = Scope::of_task(t);
    if !boards.contains_key(&sc.key) {
        let cfg = if perm::can(tx, user, Perm::ReadTasks, &sc.target())? { Some(board_with_config(tx, &sc)?.1) } else { None };
        boards.insert(sc.key.clone(), cfg);
    }
    Ok(boards[&sc.key].as_ref().is_some_and(|cfg| cfg.done_column() != Some(t.column_id.as_str())))
}

/// A task that is with `who` since `at`, with what was said on it from then on.
fn with(tx: &mut Tx<'_>, user: &User, names: &mut Names, t: &TaskRow, who: &str, at: Option<i64>) -> MiniResult<Value> {
    let mut said = Vec::new();
    for c in tx.task_comments_since(&t.id, at.unwrap_or(0), TALK)? {
        said.push(comment_json(tx, user, names, &c)?);
    }
    Ok(json!({
        "id": t.id, "title": t.title, "workspaceId": t.workspace_id, "projectId": t.project_id, "due": t.due,
        "assignee": t.assignee, "holder": names.user(tx, who)?, "given": {"at": at, "said": said},
    }))
}
