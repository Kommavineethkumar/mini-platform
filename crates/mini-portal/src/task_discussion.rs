//! Threads, reactions and the authenticated organisation mentions inbox.
use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentInput {
    #[serde(flatten)]
    pub comment: CommentIn,
    pub parent_id: Option<String>,
    /// The caller's own key for this comment: sent again with it, the same comment is answered, not written twice.
    pub client_id: Option<String>,
}
#[derive(Deserialize)]
pub struct ReactionInput {
    pub emoji: String,
    /// Which way, so the same request twice changes nothing. Left out by older Minis: the reaction is turned round.
    pub on: Option<bool>,
}

pub fn add(tx: &mut Tx<'_>, user: &User, task: &str, input: CommentInput) -> MiniResult<Value> {
    let answered = match &input.parent_id {
        Some(parent) => {
            let t = find_task(tx, task)?;
            require(tx, user, Perm::WriteTasks, &Scope::of_task(&t))?;
            let found = tx.task_comments(task)?.into_iter().find(|c| &c.id == parent);
            Some(found.ok_or_else(|| MiniError::not_found("The parent comment is not on this task."))?)
        }
        None => None,
    };
    let from = input.comment.from.as_ref().map(Address::to_string).unwrap_or_default();
    let digest = sent_digest(&[task, input.parent_id.as_deref().unwrap_or_default(), &from, input.comment.body.trim()]);
    let client_id = clean_client_id(input.client_id)?;
    if let Some(key) = &client_id {
        let t = find_task(tx, task)?;
        require(tx, user, Perm::WriteTasks, &Scope::of_task(&t))?;
        if let Some(made) = sent_already(tx, Sent::Comment, user, key, &digest)? {
            let comment = comments_json(tx, user, task)?.into_iter().find(|c| c["id"] == made.as_str());
            return Ok(json!({"comment": comment.ok_or_else(|| MiniError::not_found("Comment not found on this task."))?}));
        }
    }
    let mut answer = add_comment_to(tx, user, task, input.comment, answered.as_ref())?;
    let id = answer["comment"]["id"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    if let Some(parent) = input.parent_id {
        tx.discussion_thread(&id, &parent)?;
    }
    if let Some(key) = &client_id {
        tx.sent_now(Sent::Comment, &user.id, key, &id, &digest)?;
    }
    answer["comment"]["thread"] = tx.discussion_meta(&id)?;
    Ok(answer)
}
pub(super) fn mentions(
    tx: &mut Tx<'_>,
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
    tx: &mut Tx<'_>,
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
    if !tx.discussion_react(comment, &user.id, &input.emoji, input.on)? {
        return tx.discussion_meta(comment);
    }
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
pub fn inbox(tx: &mut Tx<'_>, user: &User, org: &str, apps: bool, news: bool, away: bool, keeping: bool, shares: bool) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut visible = Vec::new();
    for mut item in tx.notifications(&org.id, &user.id)? {
        let readable = if let Some(task) = item["taskId"].as_str() {
            match find_task(tx, task) {
                Ok(t) if require(tx, user, Perm::ReadTasks, &Scope::of_task(&t)).is_ok() => {
                    // A review request lasts while it is pending and the reader may still decide it: once someone has
                    // approved or rejected it (or the reader lost the role), there is nothing left to do here.
                    match item["kind"].as_str() {
                        Some("review_requested") => t.approval_status == "pending" && crate::tasks::can_decide(tx, user, &t)?,
                        Some("assigned_plan_changes") => match item["planResultId"].as_str() {
                            Some(result) => crate::tasks::can_see_assigned_plan_changes(tx, user, &t, result)?,
                            None => false,
                        },
                        Some("assigned_plan_revision_ready") => match item["planResultId"].as_str() {
                            Some(result) => crate::tasks::pending_assigned_plan_revision(tx, user, task, result)?.is_some(),
                            None => false,
                        },
                        Some("assigned_plan_revision_decided") => match item["planResultId"].as_str() {
                            Some(result) => current_v2_notice(tx,user,&t,result)?.is_some(),
                            None => false,
                        },
                        Some("assigned_plan_successor_ready" | "assigned_plan_successor_decided") => match item["planResultId"].as_str().and_then(|v| v.split_once(':')) {
                            Some((original,parent)) if item["kind"] == "assigned_plan_successor_ready" =>
                                crate::tasks::assigned_plan_successor_for_notice(tx,user,task,original,parent)?.is_some(),
                            Some((original,parent)) => crate::tasks::assigned_plan_successor_outcome_for_notice(tx,user,&t,original,parent)?.is_some(),
                            None => false,
                        },
                        _ => true,
                    }
                }
                _ => false,
            }
        } else if let Some(conversation) = item["conversationId"].as_str() {
            crate::service::messages::can_read(tx, user, conversation)?
        } else {
            false
        };
        if readable && matches!(item["kind"].as_str(), Some("assigned_plan_changes" | "assigned_plan_revision_ready" | "assigned_plan_revision_decided" |
            "assigned_plan_successor_ready" | "assigned_plan_successor_decided")) {
            if let Some(row) = item.as_object_mut() { row.remove("planResultId"); }
            visible.push(item);
        } else if readable {
            // A task that holds a linked external review carries its summary (Prompt 39): the same feed, no second one.
            if let Some(task) = item["taskId"].as_str().map(String::from) {
                if let Some(summary) = crate::service::external_review::summary_for_task(tx, &task)? {
                    item["externalReview"] = summary;
                }
            }
            visible.push(item);
        }
    }
    if news {
        visible.extend(crate::service::announcements::notices(tx, user, &org.id, mini_contract::now_ms())?);
    }
    if away {
        visible.extend(crate::service::time_away::notices(tx, user, &org.id, mini_contract::now_ms())?);
    }
    if shares {
        visible.extend(crate::service::project_shares::notices(tx, user, &org.id)?);
    }
    if apps {
        visible.extend(crate::service::app_sharing::notices(tx, user, &org.id)?);
    }
    if keeping {
        visible.extend(crate::service::app_keeping::notices(tx, user, &org.id)?);
    }
    // Reminders of messages they saved, and messages of theirs that could not go at their time.
    visible.extend(crate::service::message_saved::inbox_rows(tx, user, &org.id)?);
    visible.extend(crate::service::message_later::inbox_rows(tx, user, &org.id)?);
    visible.extend(crate::service::thanks::inbox_rows(tx, user, &org)?);
    visible.sort_by_key(|v| std::cmp::Reverse(v["createdAt"].as_i64().unwrap_or(0)));
    visible.truncate(100);
    Ok(json!({"notifications":visible}))
}
/// An explicit read of one current review note, not a read marker or review action.
pub fn open_assigned_plan_change(tx: &mut Tx<'_>, user: &User, org: &str, id: &str) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let absent = || MiniError::not_found("This Agent plan notice is no longer available.");
    let (task_id, result) = tx.assigned_plan_notice(&org.id, &user.id, id, "assigned_plan_changes")?.ok_or_else(absent)?;
    let task = find_task(tx, &task_id)?;
    if task.org_id != org.id ||
        !perm::can(tx, user, Perm::ReadTasks, &Scope::of_task(&task).target())? ||
        !crate::tasks::can_see_assigned_plan_changes(tx, user, &task, &result)? {
        return Err(absent());
    }
    let receipt = tx.assigned_agent_plan_changes(&task_id, &result, &user.id)?.ok_or_else(absent)?;
    Ok(json!({
        "kind":"assigned-plan-change-feedback", "notificationId":id, "orgId":org.id, "authorId":user.id,
        "taskId":task.id, "workspaceId":task.workspace_id, "projectId":task.project_id,
        "feedback":receipt.feedback, "recordedAt":receipt.recorded_at,
    }))
}

pub fn open_assigned_plan_revision(tx: &mut Tx<'_>, user: &User, org: &str, id: &str) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let absent = || MiniError::not_found("This revised Agent plan notice is no longer available.");
    let (task_id, original) = tx.assigned_plan_notice(&org.id, &user.id, id, "assigned_plan_revision_ready")?.ok_or_else(absent)?;
    let task = find_task(tx, &task_id)?;
    if task.org_id != org.id { return Err(absent()); }
    let draft = crate::tasks::pending_assigned_plan_revision(tx, user, &task_id, &original)?.ok_or_else(absent)?;
    Ok(json!({
        "kind":"assigned-plan-revision-preview", "version":2, "notificationId":id, "orgId":org.id, "reviewerId":user.id,
        "taskId":task.id, "workspaceId":task.workspace_id, "projectId":task.project_id, "text":draft.output,
    }))
}

pub fn open_assigned_plan_outcome(tx: &mut Tx<'_>, user: &User, org: &str, id: &str) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let absent = || MiniError::not_found("This revised Agent plan outcome is no longer available.");
    let (task_id, original) = tx.assigned_plan_notice(&org.id, &user.id, id, "assigned_plan_revision_decided")?.ok_or_else(absent)?;
    let task = find_task(tx, &task_id)?;
    if task.org_id != org.id { return Err(absent()); }
    let outcome = current_v2_notice(tx, user, &task, &original)?.ok_or_else(absent)?;
    Ok(json!({
        "kind":"assigned-plan-revision-outcome", "version":2, "notificationId":id, "orgId":org.id, "authorId":user.id,
        "taskId":task.id, "workspaceId":task.workspace_id, "projectId":task.project_id,
        "decision":outcome.decision, "feedback":outcome.feedback,
    }))
}

fn current_v2_notice(tx:&mut Tx<'_>, user:&User, task:&TaskRow, original:&str)
    -> MiniResult<Option<crate::tasks::AssignedAgentRevisionDecision>> {
    let Some(outcome) = crate::tasks::assigned_plan_revision_outcome(tx,user,task,original)? else { return Ok(None); };
    if tx.has_assigned_plan_published_child(&outcome.draft_id)? { return Ok(None); }
    Ok(Some(outcome))
}

pub fn open_assigned_plan_successor(tx:&mut Tx<'_>, user:&User, org:&str, id:&str, decision:bool) -> MiniResult<Value> {
    let org = crate::service::find_org(tx,org)?;
    perm::require(tx,user,Perm::ReadOrg,&Target::Org(org.id.clone()))?;
    let absent = || MiniError::not_found("This version 3 review notice is no longer current.");
    let kind = if decision { "assigned_plan_successor_decided" } else { "assigned_plan_successor_ready" };
    let (task_id,binding) = tx.assigned_plan_notice(&org.id,&user.id,id,kind)?.ok_or_else(absent)?;
    let (original,parent) = binding.split_once(':').ok_or_else(absent)?;
    let task = find_task(tx,&task_id)?;
    if task.org_id != org.id { return Err(absent()); }
    let mut reply = json!({
        "version":3,"notificationId":id,"orgId":org.id,"taskId":task.id,
        "workspaceId":task.workspace_id,"projectId":task.project_id,
    });
    if decision {
        let outcome = crate::tasks::assigned_plan_successor_outcome_for_notice(tx,user,&task,original,parent)?.ok_or_else(absent)?;
        reply["kind"] = json!("assigned-plan-revision-outcome");
        reply["authorId"] = json!(user.id);
        reply["decision"] = json!(outcome.decision);
        reply["feedback"] = json!(outcome.feedback);
    } else {
        let draft = crate::tasks::assigned_plan_successor_for_notice(tx,user,&task.id,original,parent)?.ok_or_else(absent)?;
        reply["kind"] = json!("assigned-plan-revision-preview");
        reply["reviewerId"] = json!(user.id);
        reply["text"] = json!(draft.output);
    }
    Ok(reply)
}

pub fn mark_read(tx: &mut Tx<'_>, user: &User, org: &str, id: &str) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    if let Some(announcement) = crate::service::announcements::of_notice(id) {
        // One to confirm stays in the inbox: opening it is not the confirmation.
        crate::service::announcements::seen(tx, user, &org.id, announcement, mini_contract::now_ms())?;
        return Ok(json!({"ok":true}));
    }
    if crate::service::time_away::is_notice(id) || crate::service::project_shares::is_notice(id) {
        // A question about covering, or about taking part in a project, is answered, not read: it goes with the answer.
        return Ok(json!({"ok":true}));
    }
    tx.notification_read(&org.id, &user.id, id)?;
    crate::service::message_later::mark_read(tx, user, &org.id, id)?;
    crate::service::message_saved::mark_read(tx, user, id)?;
    crate::service::thanks::mark_read(tx, user, id)?;
    Ok(json!({"ok":true}))
}

/// `base` is what the writer was shown, so it is compared with what they would be shown now, never with what is stored: a value
/// from before its field changed type, or an option that is gone, reads as nothing, and somebody else's bot as a handle.
pub(super) fn merge_patch(tx: &mut Tx<'_>, user: &User, defs: &[FieldDef], task: &TaskRow, patch: &mut TaskPatch) -> MiniResult<()> {
    let Some(base) = patch.base.as_ref() else {
        return Ok(());
    };
    let mut names = Names::default();
    let shown = shown_address(tx, &mut names, user, &task.org_id, task.assignee.as_ref())?;
    let label = assignee_label(tx, user, &mut names, task)?;
    let current = json!({"title":task.title,"notes":task.notes,"column":task.column_id,"due":task.due,"milestoneId":task.milestone_id,"labels":task.labels,"risk":task.risk,"fields":boardcfg::values_out(defs, &task.fields),"assignee":shown,"assigneeLabel":label});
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
        let handle = shown.as_str().and_then(Address::parse).map(AssigneeIn::Address);
        let has_it = |a: Option<&AssigneeIn>| a == now.as_ref() || (a.is_some() && a == handle.as_ref());
        if !has_it(base_assignee(base).as_ref()) && !has_it(wanted.as_ref()) {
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
