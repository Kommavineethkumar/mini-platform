//! Private, revision-bound requests to correct a shared Browser research packet.
//! A request does not edit the packet, grant access, send it to Agent, or create a new revision.

use super::{valid_id, visible_project, PacketRevision, Tx, User};
use crate::perm::{self, Perm, Target};
use crate::service::audit;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

pub struct PacketCorrection {
    pub project_id: String,
    pub packet_id: String,
    pub revision: i64,
    pub snapshot_id: String,
    pub id: String,
    pub author_id: String,
    pub requester_id: String,
    pub request_key: String,
    pub note: String,
    pub created_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateIn {
    request_id: String,
    revision: i64,
    snapshot_id: String,
    note: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListQuery {
    revision: i64,
    snapshot_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum ResponseAction {
    Acknowledged,
    Declined,
}

impl ResponseAction {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Acknowledged => "acknowledged",
            Self::Declined => "declined",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RespondIn {
    revision: i64,
    snapshot_id: String,
    action: ResponseAction,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FollowUpIn {
    revision: i64,
    snapshot_id: String,
    target_revision: i64,
    target_snapshot_id: String,
    attempt_id: Option<String>,
}

fn missing() -> MiniError {
    MiniError::not_found("This exact packet revision or correction request is unavailable.")
}

fn changed() -> MiniError {
    MiniError::new(
        ErrorCode::Conflict,
        "The packet or correction request changed. Review its exact revision.",
    )
    .with_detail(json!({"code":"packet_correction_changed"}))
}

fn exact_live_revision(
    tx: &mut dyn Tx,
    project: &str,
    packet: &str,
    revision: i64,
    snapshot: &str,
) -> MiniResult<PacketRevision> {
    let before = revision
        .checked_add(1)
        .filter(|_| revision > 0)
        .ok_or_else(missing)?;
    if !valid_id(packet) {
        return Err(missing());
    }
    let row = tx
        .packet_revisions(project, packet, before, 1)?
        .into_iter()
        .next()
        .filter(|r| r.revision == revision && r.snapshot_id == snapshot)
        .ok_or_else(missing)?;
    if !tx.packet_snapshot_live(project, snapshot, now_ms())? {
        return Err(missing());
    }
    Ok(row)
}

fn is_current(tx: &mut dyn Tx, project: &str, packet: &str, revision: i64) -> MiniResult<bool> {
    Ok(tx
        .packet_revisions(project, packet, i64::MAX, 1)?
        .first()
        .is_some_and(|r| r.revision == revision))
}

fn public(row: &PacketCorrection) -> Value {
    json!({
        "id":row.id,"projectId":row.project_id,"packetId":row.packet_id,
        "revision":row.revision,"snapshotId":row.snapshot_id,
        "authorId":row.author_id,"requesterId":row.requester_id,"note":row.note,"createdAt":row.created_at
    })
}

pub fn create(
    tx: &mut dyn Tx,
    user: &User,
    project: &str,
    packet: &str,
    input: CreateIn,
) -> MiniResult<Value> {
    let scope = visible_project(tx, user, project)?;
    perm::require(
        tx,
        user,
        Perm::WriteCollab,
        &Target::Project(project.to_owned()),
    )?;
    let source = exact_live_revision(tx, project, packet, input.revision, &input.snapshot_id)?;
    if source.author_id == user.id || !valid_id(&input.request_id) {
        return Err(MiniError::invalid(
            "Choose a teammate’s exact packet and a stable request ID.",
        ));
    }
    let note = input.note.trim();
    if note.is_empty()
        || note.chars().count() > 500
        || note
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
        || !crate::redact::scan(note).is_empty()
    {
        return Err(MiniError::invalid(
            "Use a short plain-text correction request without credentials.",
        ));
    }
    if let Some(saved) =
        tx.packet_correction_by_request(project, packet, &user.id, &input.request_id)?
    {
        if saved.revision != input.revision
            || saved.snapshot_id != input.snapshot_id
            || saved.note != note
        {
            return Err(changed());
        }
        return Ok(
            json!({"requestId":input.request_id,"correction":public(&saved),"repeated":true}),
        );
    }
    if !is_current(tx, project, packet, source.revision)? {
        return Err(changed());
    }
    if tx
        .packet_corrections(project, packet, source.revision, &user.id)?
        .len()
        >= 10
    {
        return Err(MiniError::invalid(
            "This revision already has ten requests from you.",
        ));
    }
    let author = tx.user_by_id(&source.author_id)?.ok_or_else(missing)?;
    visible_project(tx, &author, project)?;
    let row = PacketCorrection {
        project_id: project.into(),
        packet_id: packet.into(),
        revision: source.revision,
        snapshot_id: source.snapshot_id,
        id: new_id("pcr"),
        author_id: author.id,
        requester_id: user.id.clone(),
        request_key: input.request_id,
        note: note.into(),
        created_at: now_ms(),
    };
    tx.insert_packet_correction(&row)?;
    audit(
        tx,
        Some(&scope.org_id),
        Some(user),
        "research_packet.correction_requested",
        "research_packet",
        packet,
        json!({"projectId":project,"revision":row.revision,"correctionId":row.id}),
    )?;
    Ok(json!({"requestId":row.request_key,"correction":public(&row),"repeated":false}))
}

pub fn receipt(
    tx: &mut dyn Tx,
    user: &User,
    project: &str,
    packet: &str,
    request: &str,
) -> MiniResult<Value> {
    visible_project(tx, user, project)?;
    if !valid_id(packet) || !valid_id(request) {
        return Err(missing());
    }
    let saved = tx
        .packet_correction_by_request(project, packet, &user.id, request)?
        .ok_or_else(missing)?;
    exact_live_revision(tx, project, packet, saved.revision, &saved.snapshot_id)?;
    Ok(
        json!({"requestId":request,"correction":public(&saved),"current":is_current(tx, project, packet, saved.revision)?}),
    )
}

fn response_json(tx: &mut dyn Tx, row: &PacketCorrection) -> MiniResult<Value> {
    Ok(tx
        .packet_correction_response(&row.id)?
        .map(|(action, at)| {
            json!({
                "action": action, "recordedAt": at
            })
        })
        .unwrap_or(Value::Null))
}

fn readable_correction(
    tx: &mut dyn Tx,
    actor: &User,
    project: &str,
    packet: &str,
    id: &str,
    revision: i64,
    snapshot: &str,
) -> MiniResult<PacketCorrection> {
    visible_project(tx, actor, project)?;
    if !valid_id(packet) || !valid_id(id) {
        return Err(missing());
    }
    let row = tx
        .packet_correction_by_id(project, packet, id)?
        .filter(|row| {
            (row.author_id == actor.id || row.requester_id == actor.id)
                && row.revision == revision
                && row.snapshot_id == snapshot
        })
        .ok_or_else(missing)?;
    let base = exact_live_revision(tx, project, packet, revision, snapshot)?;
    if base.author_id != row.author_id {
        return Err(missing());
    }
    Ok(row)
}

pub fn response(
    tx: &mut dyn Tx,
    actor: &User,
    project: &str,
    packet: &str,
    id: &str,
    query: ListQuery,
) -> MiniResult<Value> {
    let row = readable_correction(
        tx,
        actor,
        project,
        packet,
        id,
        query.revision,
        &query.snapshot_id,
    )?;
    Ok(json!({"correction":public(&row),"response":response_json(tx, &row)?}))
}

pub fn respond(
    tx: &mut dyn Tx,
    actor: &User,
    project: &str,
    packet: &str,
    id: &str,
    input: RespondIn,
) -> MiniResult<Value> {
    let row = readable_correction(
        tx,
        actor,
        project,
        packet,
        id,
        input.revision,
        &input.snapshot_id,
    )?;
    if row.author_id != actor.id {
        return Err(missing());
    }
    let action = input.action.as_str();
    if let Some((old, at)) = tx.packet_correction_response(id)? {
        if old != action {
            return Err(changed());
        }
        return Ok(
            json!({"correction":public(&row),"response":{"action":old,"recordedAt":at},"repeated":true}),
        );
    }
    perm::require(
        tx,
        actor,
        Perm::WriteCollab,
        &Target::Project(project.into()),
    )?;
    if !is_current(tx, project, packet, row.revision)? {
        return Err(changed());
    }
    let requester = tx.user_by_id(&row.requester_id)?.ok_or_else(missing)?;
    visible_project(tx, &requester, project)?;
    let scope = visible_project(tx, actor, project)?;
    let at = now_ms();
    tx.insert_packet_correction_response(id, action, at)?;
    audit(
        tx,
        Some(&scope.org_id),
        Some(actor),
        "research_packet.correction_responded",
        "research_packet",
        packet,
        json!({"projectId":project,"revision":row.revision,"correctionId":id,"action":action}),
    )?;
    Ok(
        json!({"correction":public(&row),"response":{"action":action,"recordedAt":at},"repeated":false}),
    )
}

fn follow_up_context(
    tx: &mut dyn Tx,
    actor: &User,
    project: &str,
    packet: &str,
    id: &str,
    revision: i64,
    snapshot: &str,
) -> MiniResult<PacketCorrection> {
    let row = readable_correction(tx, actor, project, packet, id, revision, snapshot)?;
    let other_id = if actor.id == row.author_id {
        &row.requester_id
    } else {
        &row.author_id
    };
    let other = tx.user_by_id(other_id)?.ok_or_else(missing)?;
    visible_project(tx, &other, project)?;
    Ok(row)
}

fn follow_up_target(
    tx: &mut dyn Tx,
    row: &PacketCorrection,
    revision: i64,
    snapshot: &str,
) -> MiniResult<()> {
    let target = exact_live_revision(tx, &row.project_id, &row.packet_id, revision, snapshot)?;
    if target.revision <= row.revision || target.author_id != row.author_id {
        return Err(missing());
    }
    Ok(())
}

fn follow_up_view(row: &PacketCorrection, saved: Option<(i64, String, i64)>) -> Value {
    let reference = saved.map(|(revision, snapshot, at)| {
        json!({"targetRevision":revision,"targetSnapshotId":snapshot,"recordedAt":at})
    });
    json!({"correctionId":row.id,"projectId":row.project_id,"packetId":row.packet_id,
        "revision":row.revision,"snapshotId":row.snapshot_id,"followUp":reference})
}

pub fn follow_up(
    tx: &mut dyn Tx,
    actor: &User,
    project: &str,
    packet: &str,
    id: &str,
    query: ListQuery,
) -> MiniResult<Value> {
    let row = follow_up_context(
        tx,
        actor,
        project,
        packet,
        id,
        query.revision,
        &query.snapshot_id,
    )?;
    let saved = tx.packet_correction_follow_up(id)?;
    if let Some((revision, snapshot, _)) = &saved {
        follow_up_target(tx, &row, *revision, snapshot)?;
    }
    Ok(follow_up_view(&row, saved))
}

fn reviewed_follow_up(
    tx: &mut dyn Tx,
    actor: &User,
    project: &str,
    packet: &str,
    id: &str,
    input: &FollowUpIn,
) -> MiniResult<PacketCorrection> {
    let row = follow_up_context(
        tx,
        actor,
        project,
        packet,
        id,
        input.revision,
        &input.snapshot_id,
    )?;
    if row.author_id != actor.id {
        return Err(missing());
    }
    perm::require(
        tx,
        actor,
        Perm::WriteCollab,
        &Target::Project(project.into()),
    )?;
    if !tx
        .packet_correction_response(id)?
        .is_some_and(|(action, _)| action == "acknowledged")
    {
        return Err(changed());
    }
    follow_up_target(tx, &row, input.target_revision, &input.target_snapshot_id)?;
    Ok(row)
}

pub fn record_follow_up(
    tx: &mut dyn Tx,
    actor: &User,
    project: &str,
    packet: &str,
    id: &str,
    input: FollowUpIn,
) -> MiniResult<Value> {
    let row = reviewed_follow_up(tx, actor, project, packet, id, &input)?;
    if let Some(attempt) = &input.attempt_id {
        if !valid_id(attempt) {
            return Err(missing());
        }
        if tx
            .packet_correction_follow_up_closure(id, attempt)?
            .is_some()
        {
            return Err(
                MiniError::new(ErrorCode::Conflict, "This follow-up attempt is closed.")
                    .with_detail(json!({"code":"packet_correction_follow_up_closed"})),
            );
        }
    }
    if let Some(saved) = tx.packet_correction_follow_up(id)? {
        follow_up_target(tx, &row, saved.0, &saved.1)?;
        if saved.0 != input.target_revision || saved.1 != input.target_snapshot_id {
            return Err(changed());
        }
        return Ok(follow_up_view(&row, Some(saved)));
    }
    let at = now_ms();
    tx.insert_packet_correction_follow_up(
        id,
        input.target_revision,
        &input.target_snapshot_id,
        at,
    )?;
    Ok(follow_up_view(
        &row,
        Some((input.target_revision, input.target_snapshot_id, at)),
    ))
}

/// Which follow-up attempt of which correction a request addresses.
#[derive(Clone, Copy)]
pub struct FollowUpAttemptRef<'a> {
    pub project: &'a str,
    pub packet: &'a str,
    pub id: &'a str,
    pub attempt: &'a str,
}

pub fn follow_up_attempt(
    tx: &mut dyn Tx,
    actor: &User,
    target: &FollowUpAttemptRef<'_>,
    input: FollowUpIn,
    close: bool,
) -> MiniResult<Value> {
    let FollowUpAttemptRef { project, packet, id, attempt } = *target;
    if !valid_id(attempt)
        || input
            .attempt_id
            .as_deref()
            .is_some_and(|supplied| supplied != attempt)
    {
        return Err(missing());
    }
    let row = reviewed_follow_up(tx, actor, project, packet, id, &input)?;
    let mut saved = None;
    let mut closed_at = None;
    let state = if let Some((revision, snapshot, at)) =
        tx.packet_correction_follow_up_closure(id, attempt)?
    {
        if revision != input.target_revision || snapshot != input.target_snapshot_id {
            return Err(changed());
        }
        closed_at = Some(at);
        "closed"
    } else if let Some(link) = tx.packet_correction_follow_up(id)? {
        follow_up_target(tx, &row, link.0, &link.1)?;
        if link.0 != input.target_revision || link.1 != input.target_snapshot_id {
            return Err(changed());
        }
        saved = Some(link);
        "recorded"
    } else if close {
        if tx.packet_correction_follow_up_closure_count(id)? >= 16 {
            return Err(MiniError::new(
                ErrorCode::RateLimited,
                "This correction has reached its follow-up closure limit.",
            ));
        }
        let at = now_ms();
        tx.insert_packet_correction_follow_up_closure(
            id,
            attempt,
            input.target_revision,
            &input.target_snapshot_id,
            at,
        )?;
        closed_at = Some(at);
        "closed"
    } else {
        "unknown"
    };
    let mut response = follow_up_view(&row, saved);
    response["attempt"] = json!({"id":attempt,"state":state,"targetRevision":input.target_revision,
        "targetSnapshotId":input.target_snapshot_id,"closedAt":closed_at});
    Ok(response)
}

pub fn list(
    tx: &mut dyn Tx,
    user: &User,
    project: &str,
    packet: &str,
    query: ListQuery,
) -> MiniResult<Value> {
    visible_project(tx, user, project)?;
    let base = exact_live_revision(tx, project, packet, query.revision, &query.snapshot_id)?;
    let mut rows = tx.packet_corrections(project, packet, base.revision, &user.id)?;
    let more = rows.len() > 50;
    rows.truncate(50);
    let current = is_current(tx, project, packet, base.revision)?;
    let can_request = if current
        && base.author_id != user.id
        && perm::can(
            tx,
            user,
            Perm::WriteCollab,
            &Target::Project(project.into()),
        )? {
        match tx.user_by_id(&base.author_id)? {
            Some(author) => match visible_project(tx, &author, project) {
                Ok(_) => true,
                Err(e) if e.code == ErrorCode::NotFound => false,
                Err(e) => return Err(e),
            },
            None => false,
        }
    } else {
        false
    };
    let can_follow_up = base.author_id == user.id
        && perm::can(
            tx,
            user,
            Perm::WriteCollab,
            &Target::Project(project.into()),
        )?;
    let corrections = rows
        .iter()
        .map(|row| {
            let mut view = public(row);
            let response = response_json(tx, row)?;
            if !response.is_null() {
                view["response"] = response;
            }
            Ok(view)
        })
        .collect::<MiniResult<Vec<_>>>()?;
    Ok(
        json!({"projectId":project,"packetId":packet,"revision":base.revision,"snapshotId":base.snapshot_id,
        "current":current,"truncated":more,"canRequest":can_request,"canRespond":current && can_follow_up,"canFollowUp":can_follow_up,"followUpAttemptsVersion":1,"corrections":corrections }),
    )
}
