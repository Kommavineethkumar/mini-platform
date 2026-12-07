//! Project playbook distribution. Portal identity and permissions are authoritative; a method is not a grant.
use super::{audit, conflict, hash_token};
use crate::model::{Project, User};
use crate::perm::{self, Perm, Target};
use crate::redact;
use crate::store::{PlaybookRef, PlaybookRow, Tx};
use mini_contract::{MiniError, MiniResult, now_ms};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[path = "p66_playbook_rehearsal.rs"]
pub mod fixture_rehearsal;

const MAX_METHOD: usize = 128 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Publication {
    #[serde(rename = "type")]
    kind: String,
    version: u32,
    playbook_id: String,
    revision: i64,
    method_hash: String,
    method: Value,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

// Exact field allowlists for Agent payloads, including nested records.
fn object(v: &Value, required: &[&str], optional: &[&str]) -> bool {
    v.as_object().is_some_and(|m| {
        required.iter().all(|k| m.contains_key(*k))
            && m.keys()
                .all(|k| required.contains(&k.as_str()) || optional.contains(&k.as_str()))
    })
}

fn list(v: &Value, limit: usize, item: impl Fn(&Value) -> bool) -> bool {
    v.as_array()
        .is_some_and(|rows| rows.len() <= limit && rows.iter().all(item))
}

fn method_version(method: &Value) -> u32 {
    if method.get("sharedAction").is_some() { 2 } else { 1 }
}

fn valid_method(m: &Value, version: u32) -> bool {
    let has_pin = m.get("sharedAction").is_some();
    if version != method_version(m) { return false; }
    object(
        m,
        &[
            "title",
            "summary",
            "steps",
            "params",
            "tools",
            "reviewPoints",
            "outcome",
        ],
        if has_pin { &["sharedAction"] } else { &[] },
    ) && (!has_pin || valid_shared_pin(&m["sharedAction"])) && m["title"].as_str().is_some_and(|t| {
        !t.trim().is_empty() && t.chars().count() <= 120 && !t.chars().any(char::is_control)
    }) && m["summary"].is_string()
        && m["outcome"].is_string()
        && m["steps"].as_array().is_some_and(|s| !s.is_empty())
        && list(&m["steps"], 30, |s| {
            object(s, &["id", "text"], &["verification"])
                && strings(s, &["id", "text"], &["verification"])
        })
        && list(&m["params"], 12, |p| {
            object(
                p,
                &["name", "type", "label", "required"],
                &["default", "options"],
            ) && strings(p, &["name", "type", "label"], &["default"])
                && p["required"].is_boolean()
                && (!p.as_object().is_some_and(|p| p.contains_key("options"))
                    || list(&p["options"], 64, Value::is_string))
        })
        && list(&m["tools"], 100, |t| {
            object(t, &["action", "sideEffect", "schemaHash"], &[])
                && strings(t, &["action", "sideEffect", "schemaHash"], &[])
        })
        && list(&m["reviewPoints"], 8, |r| {
            object(r, &["id", "name", "afterStep", "holds"], &[])
                && strings(r, &["id", "name", "afterStep"], &[])
                && list(&r["holds"], 8, Value::is_string)
        })
}

fn valid_shared_pin(pin: &Value) -> bool {
    object(pin, &["actionId", "ownerTeamId", "revision", "contractHash"], &[])
        && pin["actionId"] == "mini.fixture.service-record"
        && pin["ownerTeamId"].as_str().is_some_and(|s| !s.is_empty() && s.len() <= 128
            && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')))
        && pin["revision"].as_i64().is_some_and(|n| (1..=i32::MAX as i64).contains(&n))
        && pin["contractHash"].as_str().is_some_and(|s| s.len() == 64
            && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

fn strings(v: &Value, required: &[&str], optional: &[&str]) -> bool {
    required.iter().all(|k| v[k].is_string())
        && optional
            .iter()
            .all(|k| v.get(k).is_none_or(Value::is_string))
}

fn sort_keys(value: &mut Value) {
    match value {
        Value::Object(map) => {
            map.sort_keys();
            map.values_mut().for_each(sort_keys);
        }
        Value::Array(list) => list.iter_mut().for_each(sort_keys),
        _ => {}
    }
}

fn contains_secret(value: &Value) -> bool {
    match value {
        Value::String(s) => !redact::scan(s).is_empty(),
        Value::Array(items) => items.iter().any(contains_secret),
        Value::Object(m) => m.values().any(contains_secret),
        _ => false,
    }
}

fn project(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Project> {
    let not_found = || MiniError::not_found("Project not found.");
    let p = tx.project_by_id(id)?.ok_or_else(not_found)?;
    if !perm::can(tx, user, Perm::ViewProject, &Target::Project(p.id.clone()))? {
        return Err(not_found());
    }
    Ok(p)
}

pub fn shared_action_options(
    tx: &mut dyn Tx, user: &User, pid: &str, query: super::shared_action_fixture::DirectoryQuery,
) -> MiniResult<Value> {
    let p = project(tx, user, pid)?;
    perm::require(tx, user, Perm::WriteCollab, &Target::Project(p.id.clone()))?;
    super::shared_action_fixture::directory(tx, user, &p.workspace_id, query)
}

pub fn shared_action_preview(tx: &mut dyn Tx, user: &User, pid: &str, owner: &str, revision: i64) -> MiniResult<Value> {
    let p = project(tx, user, pid)?;
    perm::require(tx, user, Perm::WriteCollab, &Target::Project(p.id.clone()))?;
    super::shared_action_fixture::preview(tx, user, &p.workspace_id, owner, revision)
}

fn view(r: &PlaybookRow, with_method: bool) -> Value {
    let mut v = json!({
        "projectId": r.project_id, "playbookId": r.playbook_id, "revision": r.revision,
        "methodHash": r.method_hash, "title": r.title, "publisherId": r.publisher_id,
        "publishedAt": r.published_at, "retiredAt": r.retired_at,
    });
    if with_method && r.retired_at.is_none() {
        v["method"] = r.method.clone();
    }
    v
}

pub fn publish(
    tx: &mut dyn Tx,
    user: &User,
    pid: &str,
    mut input: Publication,
) -> MiniResult<Value> {
    let p = project(tx, user, pid)?;
    perm::require(tx, user, Perm::WriteCollab, &Target::Project(p.id.clone()))?;
    if input.kind != "agent-playbook-method"
        || !valid_id(&input.playbook_id)
        || !(1..=i32::MAX as i64).contains(&input.revision)
        || !valid_method(&input.method, input.version)
    {
        return Err(MiniError::invalid("Invalid playbook method or version."));
    }
    // All method keys are fixed ASCII. Sort even when serde_json is built with preserve_order.
    sort_keys(&mut input.method);
    let canonical = input.method.to_string();
    if canonical.len() > MAX_METHOD
        || contains_secret(&input.method)
        || hash_token(&canonical) != input.method_hash
    {
        return Err(MiniError::invalid(
            "Review the exact method before publishing. It must match its hash, be under 128 KB and omit secret-shaped text.",
        ));
    }
    if let Some(row) = tx.playbook_revision(pid, &user.id, &input.playbook_id, input.revision)? {
        if row.retired_at.is_some() {
            return Err(conflict(
                "This revision was retired. Publish a new revision.",
            ));
        }
        if row.method != input.method {
            return Err(conflict(
                "That revision already points to a different method. Publish a new revision.",
            ));
        }
        return Ok(json!({"playbook": view(&row, true), "created": false}));
    }
    if let Some(pin) = input.method.get("sharedAction") {
        let owner = pin["ownerTeamId"].as_str().ok_or_else(|| MiniError::invalid("Invalid action owner."))?;
        let revision = pin["revision"].as_i64().ok_or_else(|| MiniError::invalid("Invalid action revision."))?;
        let mut preview = super::shared_action_fixture::preview(tx, user, &p.workspace_id, owner, revision)?;
        let mut contract = preview["contract"].take();
        sort_keys(&mut contract);
        if preview["reference"]["actionId"] != pin["actionId"] || pin["contractHash"] != hash_token(&contract.to_string()) {
            return Err(conflict("The action contract differs from the reviewed revision."));
        }
    }
    let row = PlaybookRow {
        project_id: pid.to_string(),
        publisher_id: user.id.clone(),
        playbook_id: input.playbook_id,
        revision: input.revision,
        method_hash: input.method_hash,
        title: input.method["title"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        method: input.method,
        published_at: now_ms(),
        retired_at: None,
    };
    tx.insert_playbook_revision(&row)?;
    audit(
        tx,
        Some(&p.org_id),
        Some(user),
        "playbook.publish",
        "playbook",
        &row.playbook_id,
        json!({"projectId": pid, "publisherId": row.publisher_id, "revision": row.revision}),
    )?;
    Ok(json!({"playbook": view(&row, true), "created": true}))
}

#[derive(Deserialize)]
pub struct PlaybookListQuery {
    pub q: Option<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PlaybookCursor {
    v: u8,
    scope: String,
    published: i64,
    publisher: String,
    playbook: String,
    revision: i64,
}

fn parse_cursor(raw: &str, scope: &str) -> MiniResult<PlaybookCursor> {
    let invalid = || MiniError::invalid("Playbook page cursor does not match this search.");
    if raw.is_empty() || raw.len() > 1024 {
        return Err(invalid());
    }
    let bytes = URL_SAFE_NO_PAD.decode(raw).map_err(|_| invalid())?;
    let cursor: PlaybookCursor = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    if cursor.v != 1 || cursor.scope != scope || cursor.published < 0
        || cursor.publisher.is_empty() || cursor.publisher.len() > 128
        || !valid_id(&cursor.playbook) || cursor.revision < 1
    {
        return Err(invalid());
    }
    Ok(cursor)
}

pub fn list_project(tx: &mut dyn Tx, user: &User, pid: &str, query: &PlaybookListQuery) -> MiniResult<Value> {
    project(tx, user, pid)?;
    list_revisions(tx, pid, query, None)
}

pub fn list_retired_by_me(tx: &mut dyn Tx, user: &User, pid: &str, query: &PlaybookListQuery) -> MiniResult<Value> {
    project(tx, user, pid)?;
    perm::require(tx, user, Perm::WriteCollab, &Target::Project(pid.to_string()))?;
    list_revisions(tx, pid, query, Some(&user.id))
}

fn list_revisions(tx: &mut dyn Tx, pid: &str, query: &PlaybookListQuery, archive_publisher: Option<&str>) -> MiniResult<Value> {
    let q = query.q.as_deref().unwrap_or_default().trim();
    if q.chars().count() > 120 || q.chars().any(char::is_control) {
        return Err(MiniError::invalid("Playbook title search must be 120 characters or fewer and contain no control characters."));
    }
    let limit = query.limit.unwrap_or(100);
    if !(1..=100).contains(&limit) {
        return Err(MiniError::invalid("Playbook page size must be between 1 and 100."));
    }
    let scope = hash_token(&match archive_publisher {
        Some(publisher) => json!(["retired-by-me", pid, publisher, q]),
        None => json!([pid, q]), // Keep existing active cursors valid.
    }.to_string());
    let cursor = query.cursor.as_deref().map(|raw| parse_cursor(raw, &scope)).transpose()?;
    let rows = if let Some(publisher) = archive_publisher {
        let after = cursor.as_ref().map(|c| (c.published, c.playbook.as_str(), c.revision));
        tx.retired_playbook_revisions(pid, publisher, q, limit + 1, after)?
    } else {
        let after = cursor.as_ref().map(|c| (c.published, c.publisher.as_str(), c.playbook.as_str(), c.revision));
        tx.live_playbook_revisions(pid, q, limit + 1, after)?
    };
    let has_more = rows.len() > limit;
    let next_cursor = if has_more {
        let last = &rows[limit - 1];
        let payload = PlaybookCursor { v: 1, scope, published: last.published_at, publisher: last.publisher_id.clone(),
            playbook: last.playbook_id.clone(), revision: last.revision };
        let bytes = serde_json::to_vec(&payload).map_err(|_| MiniError::internal("Could not prepare the next playbook page."))?;
        Some(URL_SAFE_NO_PAD.encode(bytes))
    } else { None };
    let mut response = json!({
        "playbooks": rows.iter().take(limit).map(|r| view(r, false)).collect::<Vec<_>>(),
        "hasMore": has_more,
        "nextCursor": next_cursor,
    });
    if archive_publisher.is_some() {
        response["view"] = json!("retired-by-me");
    }
    // An older Portal did not apply any query. Echo it only when a search was actually applied.
    if !q.is_empty() {
        response["query"] = json!(q);
    }
    Ok(response)
}

pub fn read_revision(
    tx: &mut dyn Tx,
    user: &User,
    pid: &str,
    publisher: &str,
    id: &str,
    rev: i64,
) -> MiniResult<Value> {
    project(tx, user, pid)?;
    let r = tx
        .playbook_revision(pid, publisher, id, rev)?
        .ok_or_else(|| MiniError::not_found("Playbook revision not found."))?;
    Ok(json!({"playbook": revision_view(tx, user, &r)?}))
}

fn active_successor(tx: &mut dyn Tx, r: &PlaybookRow, next: &PlaybookRef) -> MiniResult<Option<PlaybookRow>> {
    Ok(tx.playbook_revision(&r.project_id, &next.publisher_id, &next.playbook_id, next.revision)?
        .filter(|row| row.retired_at.is_none() && row.method_hash == next.method_hash))
}

fn revision_view(tx: &mut dyn Tx, user: &User, r: &PlaybookRow) -> MiniResult<Value> {
    let mut value = view(r, true);
    if r.retired_at.is_some() {
        if let Some(stored) = tx.playbook_successor(r)? {
            let next = stored.reference;
            // Never follow the target's recommendation, even if the target is itself retired.
            value["successor"] = if let Some(target) = active_successor(tx, r, &next)? {
                let mut successor = json!({"status": "available", "revision": next, "title": target.title});
                if let Some(comp) = stored.comparison {
                    successor["comparison"] = comp["comparison"].clone();
                }
                successor
            } else if r.publisher_id == user.id {
                // The publisher needs the exact recorded reference to withdraw an unavailable recommendation.
                json!({"status": "unavailable", "revision": next})
            } else {
                json!({"status": "unavailable"})
            };
        }
    }
    Ok(value)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewedSuccessor {
    method_hash: String,
    successor: PlaybookRef,
    preview_key: Option<String>,
}

/// One-based positions compare the ordered versions, including inserts, removals and reordering.
/// Do not put old step text, tool arguments, defaults or any user data into the retained result.
fn changed_positions(before: &Value, after: &Value) -> Value {
    let before = before.as_array().map_or(&[][..], Vec::as_slice);
    let after = after.as_array().map_or(&[][..], Vec::as_slice);
    let positions: Vec<_> = (0..before.len().max(after.len()))
        .filter(|&i| before.get(i) != after.get(i))
        .map(|i| i + 1)
        .collect();
    json!({"beforeCount": before.len(), "afterCount": after.len(), "changedPositions": positions})
}

fn compare_exact(tx: &mut dyn Tx, r: &PlaybookRow, next: &PlaybookRef) -> MiniResult<Value> {
    let unavailable = || conflict("Choose an exact active replacement in this project.");
    if r.retired_at.is_some()
        || (next.publisher_id == r.publisher_id && next.playbook_id == r.playbook_id && next.revision == r.revision)
    {
        return Err(unavailable());
    }
    let target = active_successor(tx, r, next)?.ok_or_else(unavailable)?;
    if !valid_method(&r.method, method_version(&r.method)) || !valid_method(&target.method, method_version(&target.method)) {
        return Err(conflict("Both exact playbook methods must be readable to compare them."));
    }
    let mut comparison = json!({
        "version": 1,
        "steps": changed_positions(&r.method["steps"], &target.method["steps"]),
        "inputs": changed_positions(&r.method["params"], &target.method["params"]),
        "actionContracts": changed_positions(&r.method["tools"], &target.method["tools"]),
        "reviewPoints": changed_positions(&r.method["reviewPoints"], &target.method["reviewPoints"]),
        "titleChanged": r.method["title"] != target.method["title"],
        "summaryChanged": r.method["summary"] != target.method["summary"],
        "outcomeChanged": r.method["outcome"] != target.method["outcome"],
    });
    if r.method["sharedAction"] != target.method["sharedAction"] {
        comparison["actionReferenceChanged"] = json!(true);
    }
    let mut response = json!({
        "projectId": r.project_id,
        "source": {"publisherId": r.publisher_id, "playbookId": r.playbook_id,
            "revision": r.revision, "methodHash": r.method_hash},
        "successor": next, "successorTitle": target.title, "comparison": comparison,
    });
    sort_keys(&mut response);
    response["previewKey"] = json!(hash_token(&response.to_string()));
    Ok(response)
}

pub fn preview_successor(
    tx: &mut dyn Tx, user: &User, pid: &str, publisher: &str, id: &str, rev: i64, reviewed: ReviewedSuccessor,
) -> MiniResult<Value> {
    project(tx, user, pid)?;
    if publisher != user.id {
        return Err(MiniError::not_found("Playbook recommendation not found."));
    }
    perm::require(tx, user, Perm::WriteCollab, &Target::Project(pid.to_string()))?;
    let r = tx.playbook_revision(pid, publisher, id, rev)?
        .ok_or_else(|| MiniError::not_found("Playbook revision not found."))?;
    if r.method_hash != reviewed.method_hash {
        return Err(conflict("Review the exact playbook revision before choosing a replacement."));
    }
    compare_exact(tx, &r, &reviewed.successor)
}

pub fn retire(
    tx: &mut dyn Tx,
    user: &User,
    pid: &str,
    publisher: &str,
    id: &str,
    rev: i64,
    reviewed: Option<ReviewedSuccessor>,
) -> MiniResult<Value> {
    let p = project(tx, user, pid)?;
    if publisher == user.id {
        perm::require(tx, user, Perm::WriteCollab, &Target::Project(p.id.clone()))?;
    } else {
        perm::require(
            tx,
            user,
            Perm::ManageProject,
            &Target::Project(p.id.clone()),
        )?;
    }
    let mut r = tx
        .playbook_revision(pid, publisher, id, rev)?
        .ok_or_else(|| MiniError::not_found("Playbook revision not found."))?;
    let changed = r.retired_at.is_none();
    if let Some(ref reviewed) = reviewed {
        // Only the original publisher can recommend a method, even if a project admin can retire it.
        if publisher != user.id || r.method_hash != reviewed.method_hash {
            return Err(conflict("The publisher must review this exact revision before recommending a replacement."));
        }
        let next = &reviewed.successor;
        if changed {
            let preview = compare_exact(tx, &r, next)?;
            if preview["previewKey"].as_str() != reviewed.preview_key.as_deref() {
                return Err(conflict("Review the changes for this exact replacement before confirming retirement."));
            }
            tx.insert_playbook_successor(&r, next, &json!({"previewKey": preview["previewKey"], "comparison": preview["comparison"]}))?;
        } else {
            let saved = tx.playbook_successor(&r)?;
            let matches = saved.as_ref().is_some_and(|saved| &saved.reference == next
                && saved.comparison.as_ref().and_then(|v| v["previewKey"].as_str()) == reviewed.preview_key.as_deref());
            if !matches {
                return Err(conflict("This revision was already retired with a different choice."));
            }
        }
    }
    if changed {
        let now = now_ms();
        tx.retire_playbook_revision(pid, publisher, id, rev, now)?;
        r.retired_at = Some(now);
        audit(
            tx,
            Some(&p.org_id),
            Some(user),
            "playbook.retire",
            "playbook",
            id,
            json!({"projectId": pid, "publisherId": publisher, "revision": rev}),
        )?;
    }
    let playbook = if reviewed.is_some() { revision_view(tx, user, &r)? } else { view(&r, false) };
    Ok(json!({"playbook": playbook, "changed": changed}))
}

/// Remove only the exact recommendation the publisher reviewed. Retirement is not reversible.
pub fn withdraw_successor(
    tx: &mut dyn Tx,
    user: &User,
    pid: &str,
    publisher: &str,
    id: &str,
    rev: i64,
    reviewed: ReviewedSuccessor,
) -> MiniResult<Value> {
    let p = project(tx, user, pid)?;
    if publisher != user.id {
        return Err(MiniError::not_found("Playbook recommendation not found."));
    }
    perm::require(tx, user, Perm::WriteCollab, &Target::Project(p.id.clone()))?;
    let r = tx.playbook_revision(pid, publisher, id, rev)?
        .ok_or_else(|| MiniError::not_found("Playbook revision not found."))?;
    if r.retired_at.is_none() || r.method_hash != reviewed.method_hash {
        return Err(conflict("Review the exact retired revision before withdrawing its recommendation."));
    }
    let Some(current) = tx.playbook_successor(&r)? else {
        return Ok(json!({"playbook": view(&r, false), "changed": false}));
    };
    if current.reference != reviewed.successor {
        return Err(conflict("The replacement does not match the recommendation you reviewed."));
    }
    tx.delete_playbook_successor(&r)?;
    audit(
        tx, Some(&p.org_id), Some(user), "playbook.successor.withdraw", "playbook", id,
        json!({"projectId": pid, "publisherId": publisher, "revision": rev, "successor": current.reference}),
    )?;
    Ok(json!({"playbook": view(&r, false), "changed": true}))
}
