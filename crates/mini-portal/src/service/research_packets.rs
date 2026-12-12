//! Portal-owned numbering for project Browser research packets. Each revision is
//! still an ordinary immutable, org-visible snapshot; legacy snapshots are not grouped.

#[path = "packet_corrections.rs"]
pub mod corrections;

use super::{hash_token, random_token, snapshots};
use crate::model::{Project, User};
use crate::perm::{self, Perm, Target};
use crate::store::{PacketReservation, PacketRevision, PreparedPacket, Tx};
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublishIn {
    /// Zero starts a packet; all other values name the author's reviewed base.
    base_revision: i64,
    submission_id: String,
    title: String,
    entries: Vec<Value>,
}

#[derive(Deserialize)]
pub struct HistoryQuery {
    before: Option<i64>,
}

fn valid_id(id: &str) -> bool {
    (16..=80).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

// The dot is invalid in a legacy submission ID, so older Portals cannot publish one.
fn managed_id(id: &str) -> bool {
    id.strip_prefix("r1.").is_some_and(valid_id)
}

fn valid_entry(entry: &Value) -> bool {
    let Some(fields) = entry.as_object() else {
        return false;
    };
    let web = entry["url"].as_str().is_some_and(|url| {
        url.parse::<axum::http::Uri>().is_ok_and(|uri| {
            matches!(uri.scheme_str(), Some("http" | "https")) && uri.host().is_some()
        })
    });
    web && entry["title"]
        .as_str()
        .is_some_and(|title| !title.is_empty())
        && fields.iter().all(|(name, value)| match name.as_str() {
            "url" | "title" | "note" | "excerpt" | "pageHash" | "by" => value.is_string(),
            "addedAt" | "capturedAt" => value.as_i64().is_some_and(|n| n >= 0),
            "kind" => matches!(value.as_str(), Some("quote" | "summary" | "claim")),
            _ => false,
        })
}

fn visible_project(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Project> {
    let project = tx
        .project_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Project not found."))?;
    if !perm::can(
        tx,
        user,
        Perm::ReadOrg,
        &Target::Org(project.org_id.clone()),
    )? || !perm::can(
        tx,
        user,
        Perm::ViewProject,
        &Target::Project(project.id.clone()),
    )? {
        return Err(MiniError::not_found("Project not found."));
    }
    Ok(project)
}

fn receipt(tx: &mut dyn Tx, project: &str, row: &PacketRevision, now: i64) -> MiniResult<Value> {
    let readable = tx.packet_snapshot_live(project, &row.snapshot_id, now)?;
    Ok(
        json!({"revision": row.revision, "snapshotId": row.snapshot_id,
        "publishedAt": row.published_at,
        "readable": readable}),
    )
}

fn conflict(code: &str, message: &str, latest: i64) -> MiniError {
    MiniError::new(ErrorCode::Conflict, message)
        .with_detail(json!({"code": code, "latestRevision": latest}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReserveIn {
    base_revision: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrepareIn {
    base_revision: i64,
    prepare_key: Option<String>,
}

fn preparation_receipt(project: &str, packet: &str, id: &str, base: i64, expires_at: i64, key: Option<&str>) -> Value {
    let mut result = json!({ "projectId": project, "packetId": packet, "submissionId": id, "baseRevision": base, "expiresAt": expires_at });
    if let Some(key) = key { result["prepareKey"] = json!(key); }
    result
}

fn live_preparation(tx: &mut dyn Tx, row: &PreparedPacket, key: &str, now: i64) -> MiniResult<Value> {
    if row.closed_at.is_some() || row.expires_at <= now || tx.packet_submission(&row.project_id, &row.packet_id, &row.id)?.is_some() {
        return Err(MiniError::new(ErrorCode::Conflict, "This packet preparation is no longer open.")
            .with_detail(json!({ "code": "packet_preparation_settled" })));
    }
    Ok(preparation_receipt(&row.project_id, &row.packet_id, &row.id, row.base_revision, row.expires_at, Some(key)))
}

pub fn read_preparation(tx: &mut dyn Tx, user: &User, project_id: &str, packet: &str, key: &str) -> MiniResult<Value> {
    let project = visible_project(tx, user, project_id)?;
    perm::require(tx, user, Perm::CreateSnapshot, &Target::Org(project.org_id))?;
    let missing = || MiniError::not_found("Packet preparation not found.");
    if !valid_id(key) || !valid_id(packet) { return Err(missing()); }
    let row = tx.packet_prepare_receipt(&user.id, key)?
        .filter(|row| row.project_id == project_id && row.packet_id == packet)
        .ok_or_else(missing)?;
    live_preparation(tx, &row, key, now_ms())
}

pub fn reserve(
    tx: &mut dyn Tx, user: &User, project_id: &str, packet: &str, input: PrepareIn,
) -> MiniResult<Value> {
    let project = visible_project(tx, user, project_id)?;
    perm::require(tx, user, Perm::CreateSnapshot, &Target::Org(project.org_id))?;
    let key = input.prepare_key.as_deref();
    if !valid_id(packet) || !(0..i64::MAX - 1).contains(&input.base_revision) || key.is_some_and(|id| !valid_id(id)) {
        return Err(MiniError::invalid("Supply a valid packet, base revision and preparation key."));
    }
    let now = now_ms();
    if let Some(key) = key {
        if let Some(row) = tx.packet_prepare_receipt(&user.id, key)? {
            if row.project_id != project_id || row.packet_id != packet || row.base_revision != input.base_revision {
                return Err(MiniError::new(ErrorCode::Conflict, "This preparation key belongs to a different review.")
                    .with_detail(json!({ "code": "packet_preparation_changed" })));
            }
            return live_preparation(tx, &row, key, now);
        }
    }
    let latest = tx.packet_revisions(project_id, packet, i64::MAX, 1)?.into_iter().next();
    if latest.as_ref().is_some_and(|row| row.author_id != user.id)
        || (latest.is_none() && input.base_revision != 0)
    {
        return Err(MiniError::not_found("Research packet not found."));
    }
    let current = latest.map_or(0, |row| row.revision);
    if current != input.base_revision {
        return Err(conflict("stale_packet_revision", "This packet has a newer version. Review it before sharing again.", current));
    }
    let expires_at = now + 15 * 60 * 1_000;
    let id = format!("r1.{}", random_token());
    let row = PacketReservation { author_id: user.id.clone(), base_revision: input.base_revision, expires_at, closed_at: None };
    if !tx.reserve_packet_submission(project_id, packet, &id, key, &row, now)? {
        return Err(conflict("packet_reservation_limit", "Too many unconfirmed packet reservations.", current));
    }
    Ok(preparation_receipt(project_id, packet, &id, input.base_revision, expires_at, key))
}

pub fn publish(
    tx: &mut dyn Tx,
    user: &User,
    project_id: &str,
    packet: &str,
    input: PublishIn,
) -> MiniResult<Value> {
    let project = visible_project(tx, user, project_id)?;
    perm::require(
        tx,
        user,
        Perm::CreateSnapshot,
        &Target::Org(project.org_id.clone()),
    )?;
    let managed = managed_id(&input.submission_id);
    if !valid_id(packet) || !(managed || valid_id(&input.submission_id)) || input.base_revision < 0 {
        return Err(MiniError::invalid(
            "Supply valid packet and submission IDs and a nonnegative base revision.",
        ));
    }
    let latest = tx
        .packet_revisions(project_id, packet, i64::MAX, 1)?
        .into_iter()
        .next();
    if latest.as_ref().is_some_and(|r| r.author_id != user.id)
        || (latest.is_none() && input.base_revision != 0)
    {
        return Err(MiniError::not_found("Research packet not found."));
    }
    let current = latest.map_or(0, |r| r.revision);
    let proposed = input
        .base_revision
        .checked_add(1)
        .filter(|r| *r < i64::MAX)
        .ok_or_else(|| MiniError::invalid("Invalid base revision."))?;
    if !(1..=25).contains(&input.entries.len()) || !input.entries.iter().all(valid_entry) {
        return Err(MiniError::invalid(
            "Include 1–25 web page entries with a title and only supported research fields.",
        ));
    }
    let title = input.title.trim().to_owned();
    let body = json!({"type": "research-packet", "version": 1, "title": title,
        "revision": proposed, "entries": input.entries})
    .to_string();
    let content_hash = hash_token(&body);
    let now = now_ms();
    if let Some(previous) = tx.packet_submission(project_id, packet, &input.submission_id)? {
        if previous.revision == proposed && previous.content_hash == content_hash {
            return Ok(
                json!({"packetId": packet, "receipt": receipt(tx, project_id, &previous, now)?, "replayed": true}),
            );
        }
        return Err(conflict(
            "packet_submission_changed",
            "This submission was already saved with different content.",
            current,
        ));
    }
    if managed {
        let row = tx.packet_reservation(project_id, packet, &input.submission_id)?
            .filter(|row| row.author_id == user.id && row.base_revision == input.base_revision)
            .ok_or_else(|| MiniError::not_found("Packet submission not found."))?;
        if row.closed_at.is_some() {
            return Err(conflict("packet_submission_closed", "This packet submission was closed without publishing.", current));
        }
        if row.expires_at <= now {
            return Err(conflict("packet_reservation_expired", "The packet reservation expired before publication.", current));
        }
    }
    if current != input.base_revision {
        return Err(conflict(
            "stale_packet_revision",
            "This packet has a newer version. Review it before sharing again.",
            current,
        ));
    }

    let created = snapshots::create(
        tx,
        user,
        &project.org_id,
        snapshots::SnapshotIn {
            title,
            kind: "report".into(),
            content: body,
            visibility: Some("org".into()),
            workspace_id: Some(project.workspace_id),
            project_id: Some(project.id),
            expires_in_sec: None,
            expires_at: None,
            redact: None,
        },
        None,
    )?;
    let snapshot_id = created["snapshot"]["id"]
        .as_str()
        .ok_or_else(|| MiniError::new(ErrorCode::Internal, "Packet snapshot was not recorded."))?
        .to_owned();
    let row = PacketRevision {
        revision: proposed,
        author_id: user.id.clone(),
        snapshot_id,
        published_at: created["snapshot"]["createdAt"].as_i64().unwrap_or(now),
        content_hash,
    };
    tx.insert_packet_revision(project_id, packet, &input.submission_id, &row)?;
    if managed { tx.delete_packet_reservation(&input.submission_id)?; }
    Ok(
        json!({"packetId": packet, "receipt": receipt(tx, project_id, &row, now)?, "replayed": false}),
    )
}

fn closure_receipt(project: &str, packet: &str, submission: &str, base: i64, closed_at: i64) -> Value {
    json!({ "projectId": project, "packetId": packet, "submissionId": submission, "baseRevision": base,
        "state": "closed_without_publication", "closedAt": closed_at })
}

fn managed_published_receipt(
    tx: &mut dyn Tx, project: &str, packet: &str, submission: &str, row: &PacketRevision, now: i64,
) -> MiniResult<Value> {
    Ok(json!({ "projectId": project, "packetId": packet, "submissionId": submission,
        "baseRevision": row.revision - 1, "state": "published", "receipt": receipt(tx, project, row, now)? }))
}

/// Bound to the existing managed send, not to another same-title packet or a local clock.
pub fn close(
    tx: &mut dyn Tx, user: &User, project_id: &str, packet: &str, submission: &str, input: ReserveIn,
) -> MiniResult<Value> {
    let project = visible_project(tx, user, project_id)?;
    perm::require(tx, user, Perm::CreateSnapshot, &Target::Org(project.org_id))?;
    let missing = || MiniError::not_found("Packet submission not found.");
    if !valid_id(packet) || !managed_id(submission) {
        return Err(missing());
    }
    let now = now_ms();
    if let Some(previous) = tx.packet_submission(project_id, packet, submission)? {
        if previous.author_id != user.id || input.base_revision != previous.revision - 1 {
            return Err(missing());
        }
        return managed_published_receipt(tx, project_id, packet, submission, &previous, now);
    }
    let row = tx.packet_reservation(project_id, packet, submission)?
        .filter(|row| row.author_id == user.id && row.base_revision == input.base_revision)
        .ok_or_else(missing)?;
    if let Some(closed_at) = row.closed_at {
        return Ok(closure_receipt(project_id, packet, submission, row.base_revision, closed_at));
    }
    if row.expires_at > now {
        return Err(MiniError::new(ErrorCode::Conflict, "The Portal confirmation window is still open.")
            .with_detail(json!({ "code": "packet_reservation_open", "expiresAt": row.expires_at })));
    }
    tx.close_packet_reservation(submission, now)?;
    Ok(closure_receipt(project_id, packet, submission, row.base_revision, now))
}

/// Reconnect can inspect the exact send without posting the reviewed packet again.
pub fn lookup_submission(
    tx: &mut dyn Tx,
    user: &User,
    project: &str,
    packet: &str,
    submission: &str,
) -> MiniResult<Value> {
    visible_project(tx, user, project)?;
    let missing = || MiniError::not_found("Packet submission not found.");
    if !valid_id(packet) || !(valid_id(submission) || managed_id(submission)) {
        return Err(missing());
    }
    if let Some(previous) = tx.packet_submission(project, packet, submission)? {
        if previous.author_id != user.id { return Err(missing()); }
        let now = now_ms();
        if managed_id(submission) {
            return managed_published_receipt(tx, project, packet, submission, &previous, now);
        }
        return Ok(json!({"packetId": packet, "receipt": receipt(tx, project, &previous, now)?}));
    }
    if managed_id(submission) {
        if let Some(row) = tx.packet_reservation(project, packet, submission)?.filter(|row| row.author_id == user.id) {
            if let Some(closed_at) = row.closed_at {
                return Ok(closure_receipt(project, packet, submission, row.base_revision, closed_at));
            }
        }
    }
    Err(missing())
}

pub fn history(
    tx: &mut dyn Tx,
    user: &User,
    project_id: &str,
    packet: &str,
    query: HistoryQuery,
) -> MiniResult<Value> {
    visible_project(tx, user, project_id)?;
    if !valid_id(packet) {
        return Err(MiniError::not_found("Research packet not found."));
    }
    let mut rows = tx.packet_revisions(project_id, packet, query.before.unwrap_or(i64::MAX), 51)?;
    if rows.is_empty()
        && tx
            .packet_revisions(project_id, packet, i64::MAX, 1)?
            .is_empty()
    {
        return Err(MiniError::not_found("Research packet not found."));
    }
    let more = rows.len() > 50;
    rows.truncate(50);
    let next = if more {
        rows.last().map(|r| r.revision)
    } else {
        None
    };
    let now = now_ms();
    let revisions = rows
        .iter()
        .map(|r| receipt(tx, project_id, r, now))
        .collect::<MiniResult<Vec<_>>>()?;
    Ok(json!({"packetId": packet, "revisions": revisions, "nextBefore": next}))
}
