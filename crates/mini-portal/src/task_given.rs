//! What the caller gave teammates and still waits for: `GET /orgs/{o}/tasks/given`, the inbox's "Waiting on others".
use super::*;

/// The most tasks an answer holds, and the newest of the caller's that are looked through for them.
const MAX_GIVEN: usize = 50;
const LOOKED_THROUGH: usize = 300;
/// The newest comments a task comes with: enough to tell what its holder last said and whether the caller asked.
const TALK: usize = 20;

/// Tasks the caller themselves gave to another person that are not done, newest first. `given` says when, and holds what was
/// said on the task since; what that means (taken, asked) is read from the words, as everywhere (`ui/briefs/src/handover.ts`).
pub fn given(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let q = crate::store::OrgTaskQuery { given_by: Some(format!("user:{}", user.id)), limit: Some(LOOKED_THROUGH), ..Default::default() };
    let (mut names, mut boards) = (Names::default(), HashMap::<String, Option<BoardConfig>>::new());
    let mut out = Vec::new();
    for t in tx.tasks_for_org_query(&org.id, &q)? {
        let Some(Address::User { id: holder, host: None }) = t.assignee.clone() else { continue };
        let sc = Scope::of_task(&t);
        if !boards.contains_key(&sc.key) {
            // None: a board the caller can no longer read
            let cfg = if perm::can(tx, user, Perm::ReadTasks, &sc.target())? { Some(board_with_config(tx, &sc)?.1) } else { None };
            boards.insert(sc.key.clone(), cfg);
        }
        let Some(cfg) = &boards[&sc.key] else { continue };
        if cfg.done_column() == Some(t.column_id.as_str()) {
            continue;
        }
        let at = tx.task_given_at(&t.id, &holder)?;
        let mut said = Vec::new();
        for c in tx.task_comments_since(&t.id, at.unwrap_or(0), TALK)? {
            said.push(comment_json(tx, user, &mut names, &c)?);
        }
        out.push(json!({
            "id": t.id, "title": t.title, "workspaceId": t.workspace_id, "projectId": t.project_id, "due": t.due,
            "assignee": t.assignee, "holder": names.user(tx, &holder)?, "given": {"at": at, "said": said},
        }));
        if out.len() == MAX_GIVEN {
            break;
        }
    }
    Ok(json!({"tasks": out}))
}
