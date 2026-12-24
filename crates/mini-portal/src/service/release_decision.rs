//! Release readiness decision records (Prompt 60): two teams bring accepted deliverables, check results, explicit risks and
//! evidence links into one read-only record. Sign-offs and decisions are tied to the version and hash the lead saw; a change
//! to the items is a new version that needs fresh sign-off; the record freezes when both leads decide on the same version.
//! The pure rules are in `crate::release_decision`. Recording a decision ships and deploys nothing.
//!
//! Who may do what, enforced here: only someone in one of the two teams can see a record (anyone else gets "not found", an
//! org admin or operator included, unless they are in a team); only a team's lead (`Workspace::lead_user_id`) can change
//! that team's items, sign off or decide. Typed conflicts carry `detail.code`: `record_frozen`, `stale_version`,
//! `version_mismatch`, `evidence_changed`, `already_signed`, `already_decided`, `signoff_required`.

use super::{audit, find_org};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::release_decision::*;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateIn {
    pub title: String,
    /// The two participating teams (workspaces of this org).
    pub workspace_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemsIn {
    /// The latest version the lead saw. A different latest version means someone else changed the record first.
    pub base_version: i64,
    pub items: Vec<ItemIn>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignoffIn {
    pub version: i64,
    /// The content hash of that version, as the reviewer saw it.
    pub content_hash: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionIn {
    pub version: i64,
    pub content_hash: String,
    /// `proceed` or `hold`.
    pub choice: String,
    /// Why: required, and kept with the record.
    pub reason: String,
}

fn typed(code: &str, message: impl Into<String>, extra: Value) -> MiniError {
    let mut detail = json!({"code": code});
    if let (Some(d), Some(e)) = (detail.as_object_mut(), extra.as_object()) {
        d.extend(e.clone());
    }
    MiniError::new(ErrorCode::Conflict, message).with_detail(detail)
}

fn frozen_error(rec: &RecordRow) -> MiniError {
    typed(
        "record_frozen",
        "This readiness record is frozen: its decision is recorded and it can no longer change.",
        json!({"frozenVersion": rec.frozen_version, "outcome": rec.outcome}),
    )
}

/// Where a user stands on a record: in which team, and whether that team's lead.
struct Standing {
    ws: Workspace,
    lead: bool,
}

fn standing(tx: &mut Tx<'_>, user: &User, rec: &RecordRow) -> MiniResult<Option<Standing>> {
    if !tx.org_member(&rec.org_id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active) {
        return Ok(None);
    }
    let mut member = None;
    for id in [&rec.workspace_a, &rec.workspace_b] {
        let Some(ws) = tx.workspace_by_id(id)? else { continue };
        let lead = ws.lead_user_id.as_deref() == Some(user.id.as_str());
        if lead {
            return Ok(Some(Standing { ws, lead: true }));
        }
        if member.is_none() && tx.scope_member_role(MemberScope::Workspace, &ws.id, &user.id)?.is_some() {
            member = Some(Standing { ws, lead: false });
        }
    }
    Ok(member)
}

fn not_found() -> MiniError {
    MiniError::not_found("Readiness record not found.")
}

fn load(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<(RecordRow, Standing)> {
    let org = find_org(tx, org_key)?;
    let rec = tx.release_record(id)?.filter(|r| r.org_id == org.id).ok_or_else(not_found)?;
    let st = standing(tx, user, &rec)?.ok_or_else(not_found)?;
    Ok((rec, st))
}

fn lead_of(st: &Standing) -> MiniResult<()> {
    if st.lead {
        Ok(())
    } else {
        Err(MiniError::forbidden("Only the lead of a participating team can change this record, sign off or decide."))
    }
}

fn parse_items(v: &VersionRow) -> MiniResult<Vec<Item>> {
    serde_json::from_str(&v.items_json).map_err(|e| MiniError::internal(format!("corrupt release version: {e}")))
}

/// The items as they stand now: evidence that links to a snapshot shows revoked once the snapshot is revoked, expired or gone.
fn effective(tx: &mut Tx<'_>, items: &[Item], now: i64) -> MiniResult<Vec<Item>> {
    let mut out = items.to_vec();
    for i in out.iter_mut().filter(|i| i.kind == "evidence" && i.status == "live") {
        if let Some(sid) = i.snapshot_id.clone() {
            let gone = tx.snapshot_by_id(&sid)?.is_none_or(|s| s.revoked_at.is_some() || s.expires_at <= now);
            if gone {
                i.status = "revoked".into();
            }
        }
    }
    Ok(out)
}

fn insert_version(tx: &mut Tx<'_>, rec_id: &str, version: i64, items: &[Item], reason: String, user: &User, now: i64) -> MiniResult<VersionRow> {
    let row = VersionRow {
        record_id: rec_id.into(),
        version,
        content_hash: version_hash(items),
        items_json: serde_json::to_string(items).map_err(|e| MiniError::internal(e.to_string()))?,
        reason,
        created_by: user.id.clone(),
        created_at: now,
    };
    tx.release_insert_version(&row)?;
    Ok(row)
}

fn name_of(tx: &mut Tx<'_>, id: &str) -> MiniResult<Value> {
    Ok(match tx.user_by_id(id)? {
        Some(u) => json!({"id": u.id, "name": u.name}),
        None => json!({"id": id, "name": "Unknown"}),
    })
}

fn team(tx: &mut Tx<'_>, id: &str) -> MiniResult<Value> {
    Ok(match tx.workspace_by_id(id)? {
        Some(w) => {
            let lead = match &w.lead_user_id {
                Some(l) => name_of(tx, l)?,
                None => Value::Null,
            };
            json!({"id": w.id, "name": w.name, "lead": lead})
        }
        None => json!({"id": id, "name": "Removed team", "lead": null}),
    })
}

fn action_json(tx: &mut Tx<'_>, a: &ActionRow) -> MiniResult<Value> {
    let seen: Value = serde_json::from_str(&a.seen_items_json).unwrap_or(Value::Null);
    Ok(json!({
        "id": a.id, "kind": a.kind, "version": a.version, "workspaceId": a.workspace_id, "choice": a.choice,
        "by": name_of(tx, &a.user_id)?, "note": a.note, "contentHash": a.seen_hash, "seenItems": seen, "createdAt": a.created_at,
    }))
}

/// The whole record for a viewer in one of the teams: read-only. `select` picks a version; the default is the frozen
/// one, else the latest.
fn view(tx: &mut Tx<'_>, rec: &RecordRow, st: &Standing, select: Option<i64>, now: i64) -> MiniResult<Value> {
    let versions = tx.release_versions(&rec.id)?;
    let latest = versions.last().map(|v| v.version).unwrap_or(0);
    let picked = select.or(rec.frozen_version).unwrap_or(latest);
    let chosen = versions.iter().find(|v| v.version == picked).ok_or_else(|| MiniError::not_found("That version does not exist."))?;
    let stored = parse_items(chosen)?;
    let live = effective(tx, &stored, now)?;
    let actions = tx.release_actions(&rec.id)?;

    let mut item_views = Vec::new();
    for (s, l) in stored.iter().zip(live.iter()) {
        let mut v = serde_json::to_value(s).unwrap_or(Value::Null);
        v["itemHash"] = json!(item_hash(s));
        v["currentStatus"] = json!(l.status);
        v["changedSinceVersion"] = json!(l.status != s.status);
        item_views.push(v);
    }
    let changed: Vec<&str> = stored.iter().zip(live.iter()).filter(|(s, l)| s.status != l.status).map(|(s, _)| s.id.as_str()).collect();

    let mut teams = Vec::new();
    let mut choices = Vec::new();
    for ws_id in [&rec.workspace_a, &rec.workspace_b] {
        let mut t = team(tx, ws_id)?;
        let at_version = |kind: &str| actions.iter().find(|a| a.version == picked && a.workspace_id == *ws_id && a.kind == kind);
        t["signedOff"] = json!(at_version("signoff").is_some());
        t["decision"] = json!(at_version("decision").and_then(|a| a.choice.clone()));
        if let Some(c) = at_version("decision").and_then(|a| a.choice.as_deref()) {
            choices.push(c.to_string());
        }
        teams.push(t);
    }
    let choice_refs: Vec<&str> = choices.iter().map(String::as_str).collect();

    let mut action_views = Vec::new();
    for a in &actions {
        let mut v = action_json(tx, a)?;
        v["onSelectedVersion"] = json!(a.version == picked);
        v["onLatestVersion"] = json!(a.version == latest);
        action_views.push(v);
    }
    let version_views: Vec<Value> = versions
        .iter()
        .map(|v| json!({"version": v.version, "contentHash": v.content_hash, "reason": v.reason, "createdAt": v.created_at, "createdBy": v.created_by,
            "signoffs": actions.iter().filter(|a| a.version == v.version && a.kind == "signoff").count(),
            "decisions": actions.iter().filter(|a| a.version == v.version && a.kind == "decision").count()}))
        .collect();

    let frozen = rec.frozen_version.is_some();
    Ok(json!({
        "readOnly": true,
        "record": {
            "id": rec.id, "orgId": rec.org_id, "title": rec.title, "teams": teams, "createdAt": rec.created_at,
            "createdBy": name_of(tx, &rec.created_by)?,
            "state": if frozen { "frozen" } else { "open" }, "frozenVersion": rec.frozen_version, "frozenAt": rec.frozen_at,
            "outcome": rec.outcome, "latestVersion": latest,
        },
        "selected": {
            "version": picked, "contentHash": chosen.content_hash, "reason": chosen.reason, "isLatest": picked == latest,
            "items": item_views,
            // What was still open in the version the teams looked at, and what has moved since.
            "unresolved": unresolved(&stored),
            "changedSinceVersion": changed,
            "agreement": agreement(&choice_refs),
        },
        "needsSync": !frozen && picked == latest && !changed.is_empty(),
        "versions": version_views,
        "actions": action_views,
        "viewer": {"workspaceId": st.ws.id, "isLead": st.lead, "canAct": st.lead && !frozen},
    }))
}

pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for rec in tx.release_records_for_org(&org.id)? {
        let Some(st) = standing(tx, user, &rec)? else { continue };
        let latest = tx.release_versions(&rec.id)?.last().map(|v| v.version).unwrap_or(0);
        out.push(json!({
            "id": rec.id, "title": rec.title, "state": if rec.frozen_version.is_some() { "frozen" } else { "open" },
            "outcome": rec.outcome, "latestVersion": latest, "createdAt": rec.created_at, "frozenAt": rec.frozen_at,
            "teams": [team(tx, &rec.workspace_a)?, team(tx, &rec.workspace_b)?], "viewerIsLead": st.lead,
        }));
    }
    Ok(json!({"records": out}))
}

pub fn get(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, version: Option<i64>) -> MiniResult<Value> {
    let (rec, st) = load(tx, user, org_key, id)?;
    view(tx, &rec, &st, version, now_ms())
}

pub fn create(tx: &mut Tx<'_>, user: &User, org_key: &str, input: CreateIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let title = input.title.trim().to_string();
    if title.is_empty() || title.chars().count() > 200 || title.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid("title must be 1–200 characters."));
    }
    let [a, b] = input.workspace_ids.as_slice() else {
        return Err(MiniError::invalid("A readiness record joins exactly two teams (workspaceIds)."));
    };
    if a == b {
        return Err(MiniError::invalid("The two teams must be different."));
    }
    for id in [a, b] {
        if !tx.workspace_by_id(id)?.is_some_and(|w| w.org_id == org.id) {
            return Err(MiniError::invalid("Both teams must be workspaces of this organisation."));
        }
    }
    let now = now_ms();
    let rec = RecordRow {
        id: new_id("rel"),
        org_id: org.id.clone(),
        title,
        workspace_a: a.clone(),
        workspace_b: b.clone(),
        created_by: user.id.clone(),
        created_at: now,
        frozen_version: None,
        frozen_at: None,
        outcome: None,
    };
    let st = standing(tx, user, &rec)?.filter(|s| s.lead).ok_or_else(|| MiniError::forbidden("Only the lead of one of the two teams can open a readiness record."))?;
    tx.release_insert_record(&rec)?;
    insert_version(tx, &rec.id, 1, &[], "Record opened".into(), user, now)?;
    audit(tx, Some(&org.id), Some(user), "release_record.create", "release_record", &rec.id, json!({"title": rec.title, "teams": [a, b]}))?;
    view(tx, &rec, &st, None, now)
}

/// A team's lead adds or replaces items of their own team. Every change is a new version; the earlier one stays as it was.
pub fn put_items(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: ItemsIn) -> MiniResult<Value> {
    let (rec, st) = load(tx, user, org_key, id)?;
    lead_of(&st)?;
    if rec.frozen_version.is_some() {
        return Err(frozen_error(&rec));
    }
    let versions = tx.release_versions(&rec.id)?;
    let latest = versions.last().ok_or_else(not_found)?;
    if input.base_version != latest.version {
        return Err(typed(
            "stale_version",
            format!("The record is at version {}, not {}: read it again before changing it.", latest.version, input.base_version),
            json!({"currentVersion": latest.version, "yourVersion": input.base_version}),
        ));
    }
    if input.items.is_empty() || input.items.len() > MAX_ITEMS {
        return Err(MiniError::invalid(format!("Send 1 to {MAX_ITEMS} items.")));
    }
    let base = parse_items(latest)?;
    let mut changes = Vec::new();
    for i in input.items {
        let item = build_item(i, &st.ws.id).map_err(MiniError::invalid)?;
        if base.iter().any(|b| b.id == item.id && b.team_id != st.ws.id) {
            return Err(MiniError::forbidden(format!("Item '{}' belongs to the other team.", item.id)));
        }
        if let Some(sid) = &item.snapshot_id {
            if !tx.snapshot_by_id(sid)?.is_some_and(|s| s.org_id == rec.org_id && s.kind != super::snapshots::PAGE_KIND) {
                return Err(MiniError::invalid(format!("Item '{}' links a snapshot that does not exist in this organisation.", item.id)));
            }
        }
        changes.push(item);
    }
    let touched: Vec<String> = changes.iter().map(|c| c.id.clone()).collect();
    let merged = merge_items(&base, changes);
    let now = now_ms();
    if version_hash(&merged) == latest.content_hash {
        return view(tx, &rec, &st, None, now);
    }
    let next = latest.version + 1;
    let reason = format!("{} updated {}", st.ws.name, touched.join(", "));
    let row = insert_version(tx, &rec.id, next, &merged, reason, user, now)?;
    audit(tx, Some(&rec.org_id), Some(user), "release_record.items", "release_record", &rec.id, json!({"version": next, "contentHash": row.content_hash, "team": st.ws.id, "items": touched}))?;
    view(tx, &rec, &st, None, now)
}

/// Writes down evidence links that were revoked or expired since the latest version as a new version, so that changed
/// evidence is visible in the record's history and needs fresh sign-off.
pub fn sync(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let (rec, st) = load(tx, user, org_key, id)?;
    lead_of(&st)?;
    if rec.frozen_version.is_some() {
        return Err(frozen_error(&rec));
    }
    let now = now_ms();
    let versions = tx.release_versions(&rec.id)?;
    let latest = versions.last().ok_or_else(not_found)?;
    let stored = parse_items(latest)?;
    let live = effective(tx, &stored, now)?;
    let changed: Vec<String> = stored.iter().zip(live.iter()).filter(|(s, l)| s.status != l.status).map(|(s, _)| s.id.clone()).collect();
    if changed.is_empty() {
        return view(tx, &rec, &st, None, now);
    }
    let next = latest.version + 1;
    let row = insert_version(tx, &rec.id, next, &live, format!("Evidence link revoked or expired: {}", changed.join(", ")), user, now)?;
    audit(tx, Some(&rec.org_id), Some(user), "release_record.sync", "release_record", &rec.id, json!({"version": next, "contentHash": row.content_hash, "items": changed}))?;
    view(tx, &rec, &st, None, now)
}

/// What a sign-off or decision must satisfy: the record is open, the version is the latest, the hash is the one shown, and
/// no linked evidence has changed underneath it. Returns the stored items of that version.
fn check_seen(tx: &mut Tx<'_>, rec: &RecordRow, version: i64, hash: &str, now: i64) -> MiniResult<(VersionRow, Vec<Item>)> {
    if rec.frozen_version.is_some() {
        return Err(frozen_error(rec));
    }
    let versions = tx.release_versions(&rec.id)?;
    let latest = versions.last().ok_or_else(not_found)?;
    if version != latest.version {
        return Err(typed(
            "stale_version",
            format!("Version {version} is no longer the latest (version {}): review the new version first.", latest.version),
            json!({"currentVersion": latest.version, "yourVersion": version}),
        ));
    }
    if hash != latest.content_hash {
        return Err(typed("version_mismatch", "That content hash is not the one recorded for this version.", json!({"version": version})));
    }
    let stored = parse_items(latest)?;
    let live = effective(tx, &stored, now)?;
    let changed: Vec<String> = stored.iter().zip(live.iter()).filter(|(s, l)| s.status != l.status).map(|(s, _)| s.id.clone()).collect();
    if !changed.is_empty() {
        return Err(typed(
            "evidence_changed",
            "Evidence linked to this version changed (a link was revoked or expired). Record it as a new version first.",
            json!({"items": changed}),
        ));
    }
    Ok((latest.clone(), stored))
}

fn clean_note(label: &str, v: &str, required: bool) -> MiniResult<String> {
    let v = v.trim();
    if (required && v.is_empty()) || v.chars().count() > MAX_TEXT {
        return Err(MiniError::invalid(format!("{label} must be {}up to {MAX_TEXT} characters.", if required { "1 to " } else { "" })));
    }
    Ok(v.to_string())
}

#[allow(clippy::too_many_arguments)]
fn action(
    rec: &RecordRow,
    st: &Standing,
    user: &User,
    version: &VersionRow,
    items: &[Item],
    kind: &str,
    choice: Option<String>,
    note: String,
    now: i64,
) -> MiniResult<ActionRow> {
    Ok(ActionRow {
        id: new_id("rac"),
        record_id: rec.id.clone(),
        version: version.version,
        workspace_id: st.ws.id.clone(),
        kind: kind.into(),
        choice,
        user_id: user.id.clone(),
        seen_hash: version.content_hash.clone(),
        seen_items_json: serde_json::to_string(&seen_items(items)).map_err(|e| MiniError::internal(e.to_string()))?,
        note,
        created_at: now,
    })
}

pub fn signoff(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: SignoffIn) -> MiniResult<Value> {
    let (rec, st) = load(tx, user, org_key, id)?;
    lead_of(&st)?;
    let note = clean_note("note", &input.note, false)?;
    let now = now_ms();
    let (version, items) = check_seen(tx, &rec, input.version, &input.content_hash, now)?;
    if tx.release_actions(&rec.id)?.iter().any(|a| a.kind == "signoff" && a.version == version.version && a.workspace_id == st.ws.id) {
        return Err(typed("already_signed", "Your team already signed off this version.", json!({"version": version.version})));
    }
    let row = action(&rec, &st, user, &version, &items, "signoff", None, note, now)?;
    tx.release_insert_action(&row)?;
    audit(tx, Some(&rec.org_id), Some(user), "release_record.signoff", "release_record", &rec.id, json!({"version": version.version, "contentHash": version.content_hash, "team": st.ws.id}))?;
    view(tx, &rec, &st, None, now)
}

/// A lead's Proceed or Hold on the latest version, after their team signed it off. When both teams have decided on the same
/// version the record freezes there.
pub fn decide(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: DecisionIn) -> MiniResult<Value> {
    let (rec, st) = load(tx, user, org_key, id)?;
    lead_of(&st)?;
    if !CHOICES.contains(&input.choice.as_str()) {
        return Err(MiniError::invalid("choice must be 'proceed' or 'hold'."));
    }
    let reason = clean_note("reason", &input.reason, true)?;
    let now = now_ms();
    let (version, items) = check_seen(tx, &rec, input.version, &input.content_hash, now)?;
    let actions = tx.release_actions(&rec.id)?;
    let mine = |kind: &str| actions.iter().find(|a| a.kind == kind && a.version == version.version && a.workspace_id == st.ws.id);
    if mine("decision").is_some() {
        return Err(typed("already_decided", "Your team already decided on this version. A change needs a new version.", json!({"version": version.version})));
    }
    if !mine("signoff").is_some_and(|s| s.seen_hash == version.content_hash) {
        return Err(typed("signoff_required", "Sign off this exact version before deciding on it.", json!({"version": version.version})));
    }
    let row = action(&rec, &st, user, &version, &items, "decision", Some(input.choice.clone()), reason.clone(), now)?;
    tx.release_insert_action(&row)?;
    audit(
        tx,
        Some(&rec.org_id),
        Some(user),
        "release_record.decision",
        "release_record",
        &rec.id,
        json!({"version": version.version, "contentHash": version.content_hash, "team": st.ws.id, "choice": input.choice, "reason": reason}),
    )?;
    let other = if st.ws.id == rec.workspace_a { &rec.workspace_b } else { &rec.workspace_a };
    let theirs = actions.iter().find(|a| a.kind == "decision" && a.version == version.version && a.workspace_id == *other).and_then(|a| a.choice.clone());
    let mut rec = rec;
    if let Some(theirs) = theirs {
        let (a, b) = if st.ws.id == rec.workspace_a { (input.choice.as_str(), theirs.as_str()) } else { (theirs.as_str(), input.choice.as_str()) };
        let result = outcome(a, b);
        if tx.release_freeze(&rec.id, version.version, result, now)? {
            audit(
                tx,
                Some(&rec.org_id),
                Some(user),
                "release_record.freeze",
                "release_record",
                &rec.id,
                json!({"version": version.version, "contentHash": version.content_hash, "outcome": result, "unresolved": unresolved(&items)}),
            )?;
            rec.frozen_version = Some(version.version);
            rec.frozen_at = Some(now);
            rec.outcome = Some(result.into());
        }
    }
    view(tx, &rec, &st, None, now)
}
