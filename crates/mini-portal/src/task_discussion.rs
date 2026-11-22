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
    for person in crate::mentions::mentioned_members(tx, &task.org_id, &comment.body, &user.id)? {
        if require(tx, &person, Perm::ReadTasks, &Scope::of_task(task)).is_ok() {
            tx.notification_put(
                &task.org_id,
                NotificationAbout::TaskComment { task: &task.id, comment: &comment.id },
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
    tx.discussion_meta(comment)
}
pub fn inbox(tx: &mut dyn Tx, user: &User, org: &str) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut visible = Vec::new();
    for mut item in tx.notifications(&org.id, &user.id)? {
        let readable = if let Some(task) = item["taskId"].as_str() {
            match find_task(tx, task) {
                Ok(t) if require(tx, user, Perm::ReadTasks, &Scope::of_task(&t)).is_ok() => {
                    // A review request lasts while it is pending and the reader may still decide it: once someone has
                    // approved or rejected it (or the reader lost the role), there is nothing left to do here.
                    item["kind"] != "review_requested" || (t.approval_status == "pending" && crate::tasks::can_decide(tx, user, &t)?)
                }
                _ => false,
            }
        } else if let Some(conversation) = item["conversationId"].as_str() {
            crate::service::messages::can_read(tx, user, conversation)?
        } else {
            false
        };
        if readable {
            // A task that holds a linked external review carries its summary (Prompt 39): the same feed, no second one.
            if let Some(task) = item["taskId"].as_str().map(String::from) {
                if let Some(summary) = crate::service::external_review::summary_for_task(tx, &task)? {
                    item["externalReview"] = summary;
                }
            }
            visible.push(item);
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
    let current = json!({"title":task.title,"notes":task.notes,"column":task.column_id,"due":task.due,"milestoneId":task.milestone_id,"labels":task.labels,"risk":task.risk,"fields":task.fields,"assignee":task.assignee,"assigneeLabel":task.assignee_label});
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
    if let Some(wanted) = &patch.assignee {
        let now = match &task.assignee {
            Some(a) => Some(AssigneeIn::Address(a.clone())),
            None => task.assignee_label.clone().map(AssigneeIn::Legacy),
        };
        if base_assignee(base) != now && wanted.as_ref() != now.as_ref() {
            return Err(conflict("assignee"));
        }
    }
    let candidates = [
        ("title", patch.title.as_ref().map(|v| json!(v))),
        ("column", patch.column.as_ref().map(|v| json!(v))),
        ("due", patch.due.as_ref().map(|v| json!(v))),
        ("milestoneId", patch.milestone_id.as_ref().map(|v| json!(v))),
        ("labels", patch.labels.as_ref().map(|v| json!(v))),
        ("risk", patch.risk.as_ref().map(|v| json!(v))),
    ];
    for (key, wanted) in candidates {
        if let Some(wanted) = wanted {
            if base[key] != current[key] && wanted != current[key] {
                return Err(conflict(key));
            }
        }
    }
    Ok(())
}

/// Who the task was assigned to as the client last saw it: the `assignee` address (or, with none, the `assigneeLabel` of a
/// free-text agent), or the `{kind, id|name}` object older clients still hold.
fn base_assignee(base: &Value) -> Option<AssigneeIn> {
    match &base["assignee"] {
        Value::Null => base["assigneeLabel"].as_str().map(|l| AssigneeIn::Legacy(l.to_string())),
        other => serde_json::from_value(other.clone()).ok(),
    }
}
