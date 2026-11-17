//! Threads, reactions and the authenticated organisation mentions inbox.
use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentInput {
    #[serde(flatten)]
    pub comment: CommentIn,
    pub parent_id: Option<String>,
}
#[derive(Deserialize)]
pub struct ReactionInput {
    pub emoji: String,
}

pub fn add(tx: &mut dyn Tx, user: &User, task: &str, input: CommentInput) -> MiniResult<Value> {
    if let Some(parent) = &input.parent_id {
        let t = find_task(tx, task)?;
        require(tx, user, Perm::WriteTasks, &Scope::of_task(&t))?;
        if !tx.task_comments(task)?.iter().any(|c| &c.id == parent) {
            return Err(MiniError::not_found(
                "The parent comment is not on this task.",
            ));
        }
    }
    let mut answer = add_comment(tx, user, task, input.comment)?;
    let id = answer["comment"]["id"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    if let Some(parent) = input.parent_id {
        tx.discussion_thread(&id, &parent)?;
    }
    answer["comment"]["thread"] = tx.discussion_meta(&id)?;
    Ok(answer)
}
pub(super) fn mentions(
    tx: &mut dyn Tx,
    user: &User,
    task: &TaskRow,
    comment: &TaskComment,
) -> MiniResult<()> {
    for (member, person) in tx.org_members(&task.org_id)? {
        if member.status != MemberStatus::Active || person.id == user.id {
            continue;
        }
        let explicit = format!("@{{{}}}", person.id);
        let email = format!("@{}", person.email);
        let named = format!("@{}", person.name.replace(' ', ""));
        let mentioned = comment.body.contains(&explicit)
            || comment.body.split_whitespace().any(|word| {
                word.trim_end_matches([',', '.', '!', ':', ';']) == email
                    || word.trim_end_matches([',', '.', '!', ':', ';']) == named
            });
        if mentioned && require(tx, &person, Perm::ReadTasks, &Scope::of_task(task)).is_ok() {
            tx.notification_put(
                &task.org_id,
                &task.id,
                &comment.id,
                &person.id,
                &user.id,
                &comment.body,
            )?;
        }
    }
    Ok(())
}
pub fn react(
    tx: &mut dyn Tx,
    user: &User,
    task: &str,
    comment: &str,
    input: ReactionInput,
) -> MiniResult<Value> {
    let t = find_task(tx, task)?;
    require(tx, user, Perm::WriteTasks, &Scope::of_task(&t))?;
    if !["👍", "❤️", "🎉", "👀", "✅"].contains(&input.emoji.as_str()) {
        return Err(MiniError::invalid("Choose a supported reaction."));
    }
    if !tx.task_comments(task)?.iter().any(|c| c.id == comment) {
        return Err(MiniError::not_found("Comment not found on this task."));
    }
    tx.discussion_react(comment, &user.id, &input.emoji)?;
    audit(
        tx,
        &t.org_id,
        user,
        None,
        "task.reaction",
        "task",
        task,
        json!({"workspaceId":t.workspace_id,"projectId":t.project_id,"commentId":comment}),
    )?;
    Ok(tx.discussion_meta(comment)?)
}
pub fn inbox(tx: &mut dyn Tx, user: &User, org: &str) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut visible = Vec::new();
    for item in tx.notifications(&org.id, &user.id)? {
        if let Some(task) = item["taskId"].as_str() {
            if let Ok(t) = find_task(tx, task) {
                if require(tx, user, Perm::ReadTasks, &Scope::of_task(&t)).is_ok() {
                    visible.push(item);
                }
            }
        }
    }
    Ok(json!({"notifications":visible}))
}
pub fn mark_read(tx: &mut dyn Tx, user: &User, org: &str, id: &str) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    tx.notification_read(&org.id, &user.id, id)?;
    Ok(json!({"ok":true}))
}

pub(super) fn merge_patch(task: &TaskRow, patch: &mut TaskPatch) -> MiniResult<()> {
    let Some(base) = patch.base.as_ref() else {
        return Ok(());
    };
    let current = json!({"title":task.title,"notes":task.notes,"column":task.column_id,"due":task.due,"milestoneId":task.milestone_id,"labels":task.labels,"risk":task.risk,"fields":task.fields,"assignee":match task.assignee_kind.as_deref(){Some("user")=>json!({"kind":"user","id":task.assignee_id}),Some("agent")=>json!({"kind":"agent","name":task.assignee_id}),_=>Value::Null}});
    let conflict = |field: &str| {
        MiniError::new(
            ErrorCode::Conflict,
            format!("A teammate changed {field}. Review the latest task before saving."),
        )
        .with_detail(json!({"reason":"field_conflict","field":field,"current":current[field]}))
    };
    if let Some(notes) = &patch.notes {
        if let Some(value) =
            crate::service::collab::merge_value(&base["notes"], &json!(notes), &current["notes"])
        {
            patch.notes = value.as_str().map(String::from);
        } else {
            return Err(conflict("notes"));
        }
    }
    if let Some(fields) = &mut patch.fields {
        for (key, value) in fields.iter_mut() {
            *value = crate::service::collab::merge_value(
                &base["fields"][key],
                value,
                &current["fields"][key],
            )
            .ok_or_else(|| conflict("fields"))?;
        }
    }
    let assignee = patch.assignee.as_ref().map(|a| match a {
        Some(AssigneeIn::User { id }) => json!({"kind":"user","id":id}),
        Some(AssigneeIn::Agent { name }) => json!({"kind":"agent","name":name}),
        None => Value::Null,
    });
    let candidates = [
        ("title", patch.title.as_ref().map(|v| json!(v))),
        ("column", patch.column.as_ref().map(|v| json!(v))),
        ("due", patch.due.as_ref().map(|v| json!(v))),
        ("milestoneId", patch.milestone_id.as_ref().map(|v| json!(v))),
        ("labels", patch.labels.as_ref().map(|v| json!(v))),
        ("risk", patch.risk.as_ref().map(|v| json!(v))),
        ("assignee", assignee),
    ];
    for (key, wanted) in candidates {
        if let Some(wanted) = wanted {
            let mut previous = base[key].clone();
            if key == "assignee" {
                if let Some(obj) = previous.as_object_mut() {
                    if obj["kind"] == "user" {
                        obj.remove("name");
                    }
                }
            }
            if previous != current[key] && wanted != current[key] {
                return Err(conflict(key));
            }
        }
    }
    Ok(())
}
