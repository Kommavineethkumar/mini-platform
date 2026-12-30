//! Moving one project to another workspace without moving the whole Portal (Prompt 37,
//! docs/design/data-protection.md § Project export).
//!
//! A project manager previews what an export carries and what stays behind, then exports a bundle: a versioned
//! manifest plus a payload whose SHA-256 the manifest records. A workspace admin on the destination imports it with an
//! explicit identity map. Nothing about access travels: the importer is the only member of the new project, and a
//! mapped person keeps an assignment only where the destination already lets them see the project. Everything is
//! written through the same service functions as API calls (tasks, milestones, check-ins, snapshots), in one write
//! transaction, so an interrupted import leaves nothing behind and a retried one returns the first import's receipt.

use super::decisions::is_decision;
use super::orgs::{find_project, find_ws};
use super::project_management::{self, MilestoneIn, MilestonePatch, ProjectUpdateIn};
use super::projects::{self, ProjectCreateIn};
use super::{audit, hash_token, random_token, snapshots};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use crate::tasks::{self, DependencyIn, ScopeRef, TaskIn};
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub const FORMAT: &str = "mini.project-export";
/// 2 added `payload.decisions`. A version-1 reader refuses unknown payload fields, so the version names the change
/// instead of letting an older Portal report a newer bundle as damaged.
pub const VERSION: u32 = 2;
/// Stands for a link to an artifact carried in the same bundle; the import replaces it with the new artifact's link.
pub const ARTIFACT_MARKER: &str = "[[mini-artifact:";
/// Replaces a link to anything the bundle does not carry (an artifact not selected, revoked, expired or elsewhere).
pub const UNAVAILABLE: &str = "[unavailable: a shared artifact that was not part of this export]";
/// Snapshot kinds that never travel: a conversation snapshot is an agent or chat transcript.
const NEVER_EXPORTED_KINDS: &[&str] = &["conversation"];
/// A document-review revision (Prompt 32) stays with its review: its notes are tied to it and do not travel.
const REVIEW_REVISION_KIND: &str = "document";
/// Roles a person plays in a decision record. Everyone named in one must be mapped: the import refuses rather than
/// rewrite who owned, wrote, decided or reviewed a version.
const DECISION_OWNER: &str = "decision owner";
const DECISION_AUTHOR: &str = "decision author";
const DECIDER: &str = "decider";
const DECISION_REVIEWER: &str = "decision reviewer";
/// Stands in for evidence that did not travel; it never resolves, so the destination shows it as unavailable.
pub const UNAVAILABLE_EVIDENCE: &str = "unavailable";
/// Shown in every import receipt that names a source lead.
pub const LEAD_RULE: &str =
    "A mapped lead is given the lead role only if they can already see the destination workspace.";
/// Largest project export bundle (compact JSON of `manifest` + `payload`) accepted for export and import.
/// Holds multi-artifact projects (each snapshot is up to 512 KiB) while keeping memory and single-transaction
/// imports bounded.
pub const MAX_BUNDLE_BYTES: usize = 16 * 1024 * 1024;
/// HTTP body limit for `POST /workspaces/{ws}/project-imports`: leaves room around [`MAX_BUNDLE_BYTES`]
/// for the `{bundle, identityMap, name}` envelope and JSON whitespace.
pub const MAX_IMPORT_BODY_BYTES: usize = MAX_BUNDLE_BYTES + 2 * 1024 * 1024;
const TOO_LARGE: &str = "project_transfer_too_large";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectOut {
    pub name: String,
    pub description: String,
    pub status: String,
    pub health: Option<String>,
    pub target_date: Option<String>,
    pub lead_user_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MilestoneOut {
    pub id: String,
    pub title: String,
    pub description: String,
    pub due_date: Option<String>,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskOut {
    pub id: String,
    pub title: String,
    pub notes: String,
    pub column_id: String,
    pub due: Option<String>,
    pub labels: Vec<String>,
    pub milestone_id: Option<String>,
    pub risk: String,
    pub parent_id: Option<String>,
    /// A person on the source portal; bots and free-text agents do not travel.
    pub assignee_user_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateOut {
    pub id: String,
    pub author_user_id: String,
    pub health: String,
    pub title: Option<String>,
    pub body: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArtifactOut {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub content: String,
}

/// Evidence a decision version cites: a task or shared artifact in this bundle by its source id, or `id: null` when it
/// did not travel (the destination shows it as unavailable).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EvidenceOut {
    pub kind: DecisionLinkKind,
    pub id: Option<String>,
}

/// One version of a decision record, kept with its number, base, status and the people who wrote and decided it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecisionVersionOut {
    pub version: i64,
    pub base_version: Option<i64>,
    pub status: DecisionStatus,
    pub owner_user_id: String,
    pub outcome: String,
    pub rationale: String,
    pub evidence: Vec<EvidenceOut>,
    pub review_date: Option<String>,
    pub created_by_user_id: String,
    pub created_at: i64,
    pub decided_by_user_id: Option<String>,
    pub decided_at: Option<i64>,
}

/// Work reviewed under a decision version. Only work that travels in the bundle is carried.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecisionRefOut {
    pub kind: DecisionLinkKind,
    pub id: String,
    pub version: i64,
    pub created_by_user_id: String,
    pub created_at: i64,
}

/// A decision record: a task in `tasks` (labelled "Decision") and its versions, oldest first.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecisionOut {
    pub task_id: String,
    pub versions: Vec<DecisionVersionOut>,
    pub reviewed: Vec<DecisionRefOut>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Payload {
    pub project: ProjectOut,
    pub milestones: Vec<MilestoneOut>,
    pub tasks: Vec<TaskOut>,
    /// `(taskId, dependsOnTaskId)`, both in `tasks`.
    pub dependencies: Vec<(String, String)>,
    pub project_updates: Vec<UpdateOut>,
    pub artifacts: Vec<ArtifactOut>,
    pub decisions: Vec<DecisionOut>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Identity {
    pub source_user_id: String,
    /// Display name only: email addresses stay on the source portal.
    pub name: String,
    pub used_as: BTreeSet<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Excluded {
    pub what: String,
    pub count: Option<usize>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub format: String,
    pub version: u32,
    pub export_id: String,
    pub created_at: i64,
    pub created_by: String,
    pub source: Value,
    /// Lowercase hex SHA-256 of the payload as compact JSON with object keys sorted at every level: the form the bundle
    /// file already carries, so anyone can recompute it from the file without this Portal.
    pub payload_sha256: String,
    pub counts: BTreeMap<String, usize>,
    pub identities: Vec<Identity>,
    pub excluded: Vec<Excluded>,
    pub unavailable_links: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportIn {
    /// Shared artifacts (snapshots of this project) to carry. None are carried unless named here.
    #[serde(default)]
    pub artifact_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportIn {
    pub bundle: Value,
    /// Every source person in `manifest.identities` → a destination user id, or `null` to leave them unmapped.
    #[serde(default)]
    pub identity_map: BTreeMap<String, Option<String>>,
    /// The new project's name, when the source name is taken in the destination workspace.
    #[serde(default)]
    pub name: Option<String>,
}

fn invalid(code: &str, msg: impl Into<String>) -> MiniError {
    MiniError::invalid(msg.into()).with_detail(json!({"code": code}))
}

pub fn is_too_large(e: &MiniError) -> bool {
    e.detail.as_ref().and_then(|d| d["code"].as_str()) == Some(TOO_LARGE)
}

/// Compact JSON byte length of `v` without allocating a serialized buffer.
fn json_bytes(v: &Value) -> MiniResult<usize> {
    struct Counter(usize);
    impl std::io::Write for Counter {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0 += buf.len();
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut counter = Counter(0);
    serde_json::to_writer(&mut counter, v).map_err(|e| MiniError::internal(e.to_string()))?;
    Ok(counter.0)
}

/// Over the aggregate bundle size limit: the route answers `413 too_large`, like collab rooms and messages.
fn check_bundle_size(bundle: &Value, exporting: bool) -> MiniResult<()> {
    let bytes = json_bytes(bundle)?;
    if bytes <= MAX_BUNDLE_BYTES {
        return Ok(());
    }
    let mb = MAX_BUNDLE_BYTES / (1024 * 1024);
    let msg = if exporting {
        format!(
            "This project export is too large ({bytes} bytes; the limit is {mb} MB). Select fewer shared artifacts and try again."
        )
    } else {
        format!("This project bundle is too large ({bytes} bytes; the limit is {mb} MB).")
    };
    Err(MiniError::invalid(msg).with_detail(json!({
        "code": TOO_LARGE,
        "bytes": bytes,
        "maxBytes": MAX_BUNDLE_BYTES,
    })))
}

fn from_json<T: DeserializeOwned>(v: Value) -> MiniResult<T> {
    serde_json::from_value(v).map_err(|e| MiniError::internal(e.to_string()))
}

pub fn payload_sha256(p: &Payload) -> MiniResult<String> {
    // Through `Value` (a sorted map without serde_json's `preserve_order`), so the keys are sorted, not in struct order.
    let canonical = serde_json::to_value(p).map_err(|e| MiniError::internal(e.to_string()))?;
    let bytes = serde_json::to_vec(&canonical).map_err(|e| MiniError::internal(e.to_string()))?;
    Ok(hex::encode(Sha256::digest(&bytes)))
}

fn snapshot_live(s: &SnapshotRow, now: i64) -> bool {
    s.revoked_at.is_none() && s.expires_at > now
}

/// Replaces every snapshot link in `text`: a link to an artifact in `carried` (token hash → artifact id) becomes a
/// marker, anything else [`UNAVAILABLE`]. Link tokens never enter a bundle.
fn rewrite_links(text: &str, carried: &HashMap<String, String>, unavailable: &mut usize) -> String {
    const PATH: &str = "/snapshots/";
    let is_token = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    let is_url = |c: char| !c.is_whitespace() && !"(<\"'[]".contains(c);
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(PATH) {
        let tail = &rest[at + PATH.len()..];
        let len = tail.find(|c: char| !is_token(c)).unwrap_or(tail.len());
        if len < 20 {
            out.push_str(&rest[..at + PATH.len()]);
            rest = tail;
            continue;
        }
        let start = rest[..at]
            .rfind(|c: char| !is_url(c))
            .map(|i| i + rest[i..].chars().next().map_or(1, char::len_utf8))
            .unwrap_or(0);
        out.push_str(&rest[..start]);
        match carried.get(&hash_token(&tail[..len])) {
            Some(id) => out.push_str(&format!("{ARTIFACT_MARKER}{id}]]")),
            None => {
                out.push_str(UNAVAILABLE);
                *unavailable += 1;
            }
        }
        rest = &tail[len..];
    }
    out.push_str(rest);
    out
}

/// Replaces artifact markers with the destination links in `links`; a marker for an artifact not imported becomes
/// [`UNAVAILABLE`].
fn resolve_markers(text: &str, links: &HashMap<String, String>, unavailable: &mut usize) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(ARTIFACT_MARKER) {
        out.push_str(&rest[..at]);
        let tail = &rest[at + ARTIFACT_MARKER.len()..];
        let Some(end) = tail.find("]]") else {
            out.push_str(&rest[at..]);
            return out;
        };
        match links.get(&tail[..end]) {
            Some(link) => out.push_str(link),
            None => {
                out.push_str(UNAVAILABLE);
                *unavailable += 1;
            }
        }
        rest = &tail[end + 2..];
    }
    out.push_str(rest);
    out
}

struct Collected {
    project: Project,
    payload: Payload,
    identities: Vec<Identity>,
    excluded: Vec<Excluded>,
    unavailable_links: usize,
    artifacts: Vec<Value>,
}

fn collect(
    tx: &mut Tx<'_>,
    user: &User,
    project_id: &str,
    selected: &[String],
) -> MiniResult<Collected> {
    let project = find_project(tx, project_id)?;
    perm::require(
        tx,
        user,
        Perm::ManageProject,
        &Target::Project(project.id.clone()),
    )?;
    let now = now_ms();
    let selected: BTreeSet<&str> = selected.iter().map(String::as_str).collect();

    let mut artifacts = Vec::new();
    let mut carried_rows = Vec::new();
    let (mut transcripts, mut stale, mut not_selected) = (0, 0, 0);
    for (s, _) in tx.snapshots_for_org(&project.org_id)? {
        if s.project_id.as_deref() != Some(project.id.as_str()) {
            continue;
        }
        let reason = if NEVER_EXPORTED_KINDS.contains(&s.kind.as_str()) {
            transcripts += 1;
            Some("A conversation transcript: never exported.")
        } else if s.kind == super::snapshots::TASK_PROPOSAL_KIND {
            Some("A task edit proposal: it stays with the task and revision it was based on.")
        } else if s.kind == REVIEW_REVISION_KIND {
            Some("A document-review revision: it stays with its review and notes.")
        } else if !snapshot_live(&s, now) {
            stale += 1;
            Some("Revoked or expired.")
        } else {
            None
        };
        let chosen = reason.is_none() && selected.contains(s.id.as_str());
        if reason.is_none() && !chosen {
            not_selected += 1;
        }
        artifacts.push(json!({"id": s.id, "title": s.title, "kind": s.kind, "eligible": reason.is_none(), "selected": chosen, "reason": reason}));
        if chosen {
            // the list leaves out what is in them
            carried_rows.extend(tx.snapshot_by_id(&s.id)?);
        }
    }
    for id in &selected {
        if !carried_rows.iter().any(|s| s.id == *id) {
            return Err(invalid(
                "artifact_not_exportable",
                format!(
                    "Artifact '{id}' is not a live, exportable shared artifact of this project."
                ),
            ));
        }
    }
    let carried: HashMap<String, String> = carried_rows
        .iter()
        .map(|s| (s.token_hash.clone(), s.id.clone()))
        .collect();

    let mut unavailable_links = 0;
    let mut identities: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut note = |id: &str, role: &str| {
        identities
            .entry(id.to_owned())
            .or_default()
            .insert(role.to_owned());
    };

    if let Some(lead) = &project.lead_user_id {
        note(lead, "lead");
    }
    let milestones: Vec<MilestoneOut> = tx
        .milestones_for_project(&project.id)?
        .into_iter()
        .map(|m| MilestoneOut {
            id: m.id,
            title: m.title,
            description: m.description,
            due_date: m.due_date,
            status: m.status.as_str().to_owned(),
        })
        .collect();

    let mut rows = tx.tasks_for_project(&project.id)?;
    rows.sort_by(|a, b| {
        (a.column_id.as_str(), a.position, a.created_at).cmp(&(
            b.column_id.as_str(),
            b.position,
            b.created_at,
        ))
    });
    let ids: BTreeSet<String> = rows.iter().map(|t| t.id.clone()).collect();
    let (mut comments, mut bot_or_agent, mut field_values, mut approvals) = (0, 0, 0, 0);
    let mut dependencies = Vec::new();
    let mut task_out = Vec::new();
    for t in &rows {
        comments += tx.task_comments(&t.id)?.len();
        for (from, to) in tx.task_dependencies(&t.id)? {
            if ids.contains(&to) {
                dependencies.push((from, to));
            }
        }
        let assignee_user_id = match &t.assignee {
            Some(Address::User { id, host: None }) => {
                note(id, "assignee");
                Some(id.clone())
            }
            Some(_) => {
                bot_or_agent += 1;
                None
            }
            None => {
                bot_or_agent += usize::from(t.assignee_label.is_some());
                None
            }
        };
        field_values += usize::from(!t.fields.is_empty());
        approvals += usize::from(t.approved_by.is_some());
        task_out.push(TaskOut {
            id: t.id.clone(),
            title: t.title.clone(),
            notes: rewrite_links(&t.notes, &carried, &mut unavailable_links),
            column_id: t.column_id.clone(),
            due: t.due.clone(),
            labels: t.labels.clone(),
            milestone_id: t.milestone_id.clone(),
            risk: t.risk.as_str().to_owned(),
            parent_id: t.parent_id.clone().filter(|p| ids.contains(p)),
            assignee_user_id,
        });
    }

    let mut updates = tx.project_updates(&project.id, i64::MAX)?;
    updates.sort_by_key(|u| u.created_at);
    let project_updates: Vec<UpdateOut> = updates
        .into_iter()
        .map(|u| {
            note(&u.author_id, "author");
            UpdateOut {
                id: u.id,
                author_user_id: u.author_id,
                health: u.health.as_str().to_owned(),
                title: u.title,
                body: rewrite_links(&u.body, &carried, &mut unavailable_links),
                created_at: u.created_at,
            }
        })
        .collect();
    let artifact_out: Vec<ArtifactOut> = carried_rows
        .iter()
        .map(|s| ArtifactOut {
            id: s.id.clone(),
            title: s.title.clone(),
            kind: s.kind.clone(),
            content: rewrite_links(&s.content, &carried, &mut unavailable_links),
        })
        .collect();

    // Decision records: every version as written (history order, numbers and statuses kept), evidence by source id
    // or null when it does not travel, and reviewed work only when that work travels too.
    let carried_ids: BTreeSet<&str> = carried_rows.iter().map(|s| s.id.as_str()).collect();
    let travels = |kind: DecisionLinkKind, id: &str| match kind {
        DecisionLinkKind::Task => ids.contains(id),
        DecisionLinkKind::Snapshot => carried_ids.contains(id),
    };
    let (mut decisions, mut reviews_left) = (Vec::new(), 0);
    for t in rows.iter().filter(|t| is_decision(t)) {
        let versions = tx.decision_versions(&t.id)?;
        if versions.is_empty() {
            continue;
        }
        let mut versions_out = Vec::with_capacity(versions.len());
        for v in versions {
            note(&v.owner_id, DECISION_OWNER);
            note(&v.created_by, DECISION_AUTHOR);
            if let Some(d) = &v.decided_by {
                note(d, DECIDER);
            }
            let evidence = v
                .evidence
                .iter()
                .map(|e| {
                    let id = travels(e.kind, &e.id).then(|| e.id.clone());
                    unavailable_links += usize::from(id.is_none());
                    EvidenceOut { kind: e.kind, id }
                })
                .collect();
            versions_out.push(DecisionVersionOut {
                version: v.version,
                base_version: v.base_version,
                status: v.status,
                owner_user_id: v.owner_id,
                outcome: rewrite_links(&v.outcome, &carried, &mut unavailable_links),
                rationale: rewrite_links(&v.rationale, &carried, &mut unavailable_links),
                evidence,
                review_date: v.review_date,
                created_by_user_id: v.created_by,
                created_at: v.created_at,
                decided_by_user_id: v.decided_by,
                decided_at: v.decided_at,
            });
        }
        versions_out.sort_by_key(|v| v.version);
        let mut reviewed = Vec::new();
        for r in tx.decision_refs_for_decision(&t.id)? {
            if !travels(r.ref_kind, &r.ref_id) {
                reviews_left += 1;
                continue;
            }
            note(&r.created_by, DECISION_REVIEWER);
            reviewed.push(DecisionRefOut {
                kind: r.ref_kind,
                id: r.ref_id,
                version: r.version,
                created_by_user_id: r.created_by,
                created_at: r.created_at,
            });
        }
        decisions.push(DecisionOut {
            task_id: t.id.clone(),
            versions: versions_out,
            reviewed,
        });
    }

    let mut people = Vec::new();
    for (id, used_as) in identities {
        let name = tx
            .user_by_id(&id)?
            .map_or_else(|| "Unknown person".to_owned(), |u| u.name);
        people.push(Identity {
            source_user_id: id,
            name,
            used_as,
        });
    }
    let members = tx.scope_members(MemberScope::Project, &project.id)?.len();
    let doc_reviews = tx.dr_reviews_for_project(&project.id)?.len();
    let review_sources = tx.review_sources(&project.id)?.len();
    let review_links = tx.review_links(&project.id)?.len();
    let ex = |what: &str, count: Option<usize>, reason: &str| Excluded {
        what: what.into(),
        count,
        reason: reason.into(),
    };
    let excluded = vec![
        ex("Project members and their roles", Some(members), "Access never travels: the importer is the only member at the destination and grants access there."),
        ex("Task comments", Some(comments), "Discussion history stays with the people who wrote it on the source portal."),
        ex("Conversation snapshots (agent and chat transcripts)", Some(transcripts), "Private transcripts are never exported."),
        ex("Shared artifacts not selected", Some(not_selected), "Only artifacts the owner selects travel; links to them are marked unavailable."),
        ex("Revoked or expired shared artifacts", Some(stale), "No longer shared on the source portal."),
        ex("Bot and agent assignments, bot work and runs", Some(bot_or_agent), "Bots belong to people and keys on the source portal; the task travels unassigned."),
        ex("Custom field values", Some(field_values), "Board fields are configured per destination board."),
        ex("Approval decisions", Some(approvals), "Approvals are recorded against source people; imported tasks start unapproved."),
        ex("Credentials, tokens, keys, gateway and webhook settings", None, "Never part of a project export."),
        ex("Audit log, activity, notifications and read state", None, "Personal and operational history stays on the source portal."),
        ex("Email addresses", None, "People are listed by display name only, for the identity map."),
        ex("Other projects, workspace and organisation data", None, "Only the selected project moves."),
        ex("Decision reviews of work that does not move", Some(reviews_left), "A review only means something next to the work it reviewed."),
        ex("Document reviews (revisions, notes and replies)", Some(doc_reviews), "Each note is tied to the exact revision it was written on, so a review stays whole on the source portal."),
        ex("External review sources", Some(review_sources), "A source's signing secret and provider access never travel; a project manager connects the scope again at the destination."),
        ex("Linked external reviews (links and their mirrored pull requests or issues)", Some(review_links), "Each link and its read-only mirror stay with their source on the source portal; the review task travels as an ordinary task without the link."),
    ];
    let p = &project;
    let payload = Payload {
        project: ProjectOut {
            name: p.name.clone(),
            description: p.description.clone(),
            status: p.status.as_str().to_owned(),
            health: p.health.as_ref().map(|h| h.as_str().to_owned()),
            target_date: p.target_date.clone(),
            lead_user_id: p.lead_user_id.clone(),
        },
        milestones,
        tasks: task_out,
        dependencies,
        project_updates,
        artifacts: artifact_out,
        decisions,
    };
    Ok(Collected {
        project,
        payload,
        identities: people,
        excluded,
        unavailable_links,
        artifacts,
    })
}

fn counts(p: &Payload) -> BTreeMap<String, usize> {
    BTreeMap::from([
        ("tasks".to_owned(), p.tasks.len()),
        ("milestones".to_owned(), p.milestones.len()),
        ("dependencies".to_owned(), p.dependencies.len()),
        ("projectUpdates".to_owned(), p.project_updates.len()),
        ("artifacts".to_owned(), p.artifacts.len()),
        ("decisions".to_owned(), p.decisions.len()),
    ])
}

/// `GET /projects/{id}/export`: what an export would carry and what stays behind, before anything is created.
pub fn preview(tx: &mut Tx<'_>, user: &User, project_id: &str) -> MiniResult<Value> {
    let c = collect(tx, user, project_id, &[])?;
    Ok(json!({
        "format": FORMAT, "version": VERSION,
        "project": {"id": c.project.id, "name": c.project.name},
        "counts": counts(&c.payload),
        "artifacts": c.artifacts,
        "identities": c.identities,
        "excluded": c.excluded,
        "unavailableLinks": c.unavailable_links,
    }))
}

/// `POST /projects/{id}/export`: the bundle (`manifest` + `payload`).
pub fn export(
    tx: &mut Tx<'_>,
    user: &User,
    project_id: &str,
    input: ExportIn,
) -> MiniResult<Value> {
    let c = collect(tx, user, project_id, &input.artifact_ids)?;
    let p = &c.project;
    let manifest = Manifest {
        format: FORMAT.into(),
        version: VERSION,
        export_id: new_id("pex"),
        created_at: now_ms(),
        created_by: user.name.clone(),
        source: json!({"orgId": p.org_id, "workspaceId": p.workspace_id, "projectId": p.id, "projectName": p.name}),
        payload_sha256: payload_sha256(&c.payload)?,
        counts: counts(&c.payload),
        identities: c.identities,
        excluded: c.excluded,
        unavailable_links: c.unavailable_links,
    };
    let bundle = json!({"manifest": &manifest, "payload": &c.payload});
    check_bundle_size(&bundle, true)?;
    audit(
        tx,
        Some(&p.org_id),
        Some(user),
        "project.export",
        "project",
        &p.id,
        json!({"exportId": manifest.export_id, "counts": manifest.counts, "artifactIds": input.artifact_ids}),
    )?;
    Ok(bundle)
}

/// Checks the bundle's aggregate size, manifest format/version, and payload integrity, in that order.
pub fn verify(bundle: &Value) -> MiniResult<(Manifest, Payload)> {
    check_bundle_size(bundle, false)?;
    let m = &bundle["manifest"];
    if m["format"] != FORMAT {
        return Err(invalid(
            "unsupported_manifest",
            "This is not a Mini project export.",
        ));
    }
    if m["version"] != VERSION {
        return Err(invalid(
            "unsupported_manifest",
            format!(
                "Project export version {} is not supported; this Portal reads version {VERSION}.",
                m["version"]
            ),
        ));
    }
    let manifest: Manifest = serde_json::from_value(m.clone()).map_err(|e| {
        invalid(
            "invalid_manifest",
            format!("The manifest is malformed: {e}"),
        )
    })?;
    let payload: Payload = serde_json::from_value(bundle["payload"].clone())
        .map_err(|e| invalid("integrity", format!("The payload is malformed: {e}")))?;
    if payload_sha256(&payload)? != manifest.payload_sha256 || counts(&payload) != manifest.counts {
        return Err(invalid(
            "integrity",
            "The payload does not match its manifest: the bundle was changed or damaged.",
        ));
    }
    Ok((manifest, payload))
}

/// Destination user for `source`, if mapped and allowed to see `target`.
fn mapped_with_access(
    tx: &mut Tx<'_>,
    map: &BTreeMap<String, Option<String>>,
    source: &str,
    perm: Perm,
    target: &Target,
) -> MiniResult<Option<String>> {
    let Some(Some(dest)) = map.get(source) else {
        return Ok(None);
    };
    let Some(u) = tx.user_by_id(dest)? else {
        return Ok(None);
    };
    Ok(perm::can(tx, &u, perm, target)?.then_some(u.id))
}

/// A name from the file as it stands in a sentence of the importer's: one line, 80 characters at most.
fn one_line(name: &str) -> String {
    let name: String = name
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let name: String = name
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(80)
        .collect();
    match name.trim() {
        "" => "an unknown person".to_owned(),
        name => name.to_owned(),
    }
}

/// `POST /workspaces/{id}/project-imports`.
pub fn import(
    tx: &mut Tx<'_>,
    user: &User,
    workspace_id: &str,
    input: ImportIn,
    public_url: Option<&str>,
) -> MiniResult<Value> {
    let ws = find_ws(tx, workspace_id)?;
    perm::require(
        tx,
        user,
        Perm::CreateProject,
        &Target::Workspace(ws.id.clone()),
    )?;
    let (manifest, payload) = verify(&input.bundle)?;

    let wanted: BTreeSet<&str> = manifest
        .identities
        .iter()
        .map(|i| i.source_user_id.as_str())
        .collect();
    let missing: Vec<&str> = wanted
        .iter()
        .copied()
        .filter(|id| !input.identity_map.contains_key(*id))
        .collect();
    let unknown: Vec<&str> = input
        .identity_map
        .keys()
        .map(String::as_str)
        .filter(|id| !wanted.contains(id))
        .collect();
    if !missing.is_empty() || !unknown.is_empty() {
        return Err(MiniError::invalid(
            "Map every source person to a destination user or null, and nobody else.",
        )
        .with_detail(json!({"code": "identity_map", "missing": missing, "unknown": unknown})));
    }
    for dest in input.identity_map.values().flatten() {
        if tx.org_member(&ws.org_id, dest)?.is_none() {
            return Err(invalid(
                "identity_map",
                format!("'{dest}' is not a member of the destination organisation."),
            ));
        }
    }
    // Read from the payload (which the hash covers), not from the manifest's identity list.
    let mut decision_people = BTreeSet::new();
    for d in &payload.decisions {
        for v in &d.versions {
            decision_people.insert(v.owner_user_id.as_str());
            decision_people.insert(v.created_by_user_id.as_str());
            decision_people.extend(v.decided_by_user_id.as_deref());
        }
        decision_people.extend(d.reviewed.iter().map(|r| r.created_by_user_id.as_str()));
    }
    let unmapped: Vec<&str> = decision_people
        .iter()
        .copied()
        .filter(|p| !matches!(input.identity_map.get(*p), Some(Some(_))))
        .collect();
    if !unmapped.is_empty() {
        return Err(MiniError::invalid(
            "Decision records name who owned, wrote, decided and reviewed each version. Map each of these people to a destination user.",
        )
        .with_detail(json!({"code": "identity_map", "decisionPeople": unmapped})));
    }

    let key = format!(
        "project-import:{}:{}:{}",
        ws.id, manifest.export_id, manifest.payload_sha256
    );
    if let Some(saved) = tx.portal_setting(&key)? {
        let mut receipt: Value =
            serde_json::from_str(&saved).map_err(|e| MiniError::internal(e.to_string()))?;
        let project_id = receipt["project"]["id"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        if find_project(tx, &project_id).is_ok() {
            receipt["alreadyImported"] = json!(true);
            receipt["access"] = access(tx, &project_id)?;
            return Ok(receipt);
        }
    }

    let src = &payload.project;
    let ws_target = Target::Workspace(ws.id.clone());
    // A decision is recorded only in the name of people who are here to read it.
    let mut named = BTreeMap::new();
    let mut absent = Vec::new();
    for id in decision_people {
        let to = mapped_with_access(tx, &input.identity_map, id, Perm::ViewWorkspace, &ws_target)?;
        let active = match &to {
            Some(to) => tx
                .org_member(&ws.org_id, to)?
                .is_some_and(|m| m.status == MemberStatus::Active),
            None => false,
        };
        match to {
            Some(to) if active => {
                named.insert(id.to_owned(), to);
            }
            _ => absent.push(id),
        }
    }
    if !absent.is_empty() {
        return Err(MiniError::invalid(
            "Everyone named in a decision has to be active and able to open the workspace the project goes to. Add them there first, or choose somebody else for them.",
        )
        .with_detail(json!({"code": "identity_map", "decisionPeople": absent})));
    }
    let lead = match &src.lead_user_id {
        Some(l) => mapped_with_access(tx, &input.identity_map, l, Perm::ViewWorkspace, &ws_target)?,
        None => None,
    };
    let project = projects::create_project_with_metadata(
        tx,
        user,
        &ws.id,
        ProjectCreateIn {
            name: input.name.clone().unwrap_or_else(|| src.name.clone()),
            description: Some(src.description.clone()),
            status: Some(src.status.clone()),
            target_date: src.target_date.clone(),
            lead_user_id: lead.clone(),
            health: src.health.clone(),
            ..ProjectCreateIn::default()
        },
    )?;
    let target = Target::Project(project.id.clone());
    let mut not_applied = Vec::new();
    if let (Some(l), None) = (&src.lead_user_id, &lead) {
        not_applied.push(json!({"sourceUserId": l, "as": "lead", "reason": "unmapped or no access to the destination workspace"}));
    }

    let mut milestone_ids = HashMap::new();
    for m in &payload.milestones {
        let made = project_management::create_project_milestone(
            tx,
            user,
            &project.id,
            MilestoneIn {
                title: m.title.clone(),
                description: m.description.clone(),
                due_date: m.due_date.clone(),
            },
        )?;
        let id = made["milestone"]["id"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        if m.status != "open" {
            project_management::patch_milestone(
                tx,
                user,
                &id,
                MilestonePatch {
                    status: Some(m.status.clone()),
                    ..MilestonePatch::default()
                },
            )?;
        }
        milestone_ids.insert(m.id.clone(), id);
    }

    let tokens: HashMap<String, String> = payload
        .artifacts
        .iter()
        .map(|a| (a.id.clone(), random_token()))
        .collect();
    let links: HashMap<String, String> = tokens
        .iter()
        .map(|(id, t)| {
            let path = format!("/portal/v1/snapshots/{t}");
            (
                id.clone(),
                public_url.map_or_else(|| path.clone(), |u| format!("{u}{path}")),
            )
        })
        .collect();
    let mut unavailable = 0;
    let mut artifacts = Vec::new();
    let mut artifact_ids: HashMap<&str, String> = HashMap::new();
    for a in &payload.artifacts {
        let made = snapshots::create_with_token(
            tx,
            user,
            &ws.org_id,
            from_json(json!({
                "title": a.title, "kind": a.kind, "content": resolve_markers(&a.content, &links, &mut unavailable),
                "visibility": "org", "projectId": project.id,
            }))?,
            public_url,
            tokens[&a.id].clone(),
        )?;
        let id = made["snapshot"]["id"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        artifacts.push(json!({"sourceId": a.id, "id": id, "title": a.title, "link": links[&a.id]}));
        artifact_ids.insert(a.id.as_str(), id);
    }

    let mut task_ids: HashMap<String, String> = HashMap::new();
    let mut pending: Vec<&TaskOut> = payload.tasks.iter().collect();
    let mut assignees_dropped = 0;
    while !pending.is_empty() {
        let before = pending.len();
        let mut later = Vec::new();
        for t in pending {
            if t.parent_id.as_ref().is_some_and(|p| {
                !task_ids.contains_key(p) && payload.tasks.iter().any(|o| &o.id == p)
            }) {
                later.push(t);
                continue;
            }
            let assignee = match &t.assignee_user_id {
                Some(a) => {
                    let to =
                        mapped_with_access(tx, &input.identity_map, a, Perm::ViewProject, &target)?;
                    if to.is_none() {
                        assignees_dropped += 1;
                        not_applied.push(json!({"sourceUserId": a, "as": "assignee", "taskSourceId": t.id, "reason": "unmapped or no access to the destination project"}));
                    }
                    to
                }
                None => None,
            };
            let input_task: TaskIn = from_json(json!({
                "title": t.title,
                "notes": resolve_markers(&t.notes, &links, &mut unavailable),
                "due": t.due,
                "labels": t.labels,
                "milestoneId": t.milestone_id.as_ref().and_then(|m| milestone_ids.get(m)),
                "risk": t.risk,
                "parentId": t.parent_id.as_ref().and_then(|p| task_ids.get(p)),
                "assignee": assignee.map(|a| format!("user:{a}")),
            }))?;
            let scope = ScopeRef::Project(project.id.clone());
            let made = match tasks::create_task(
                tx,
                user,
                &scope,
                TaskIn {
                    column: Some(t.column_id.clone()),
                    ..input_task.clone()
                },
            ) {
                Ok(v) => v,
                // A custom source column the destination board does not have: the task lands in the first column.
                Err(e) if e.message.contains("has no column") => {
                    tasks::create_task(tx, user, &scope, input_task)?
                }
                Err(e) => return Err(e),
            };
            task_ids.insert(
                t.id.clone(),
                made["task"]["id"].as_str().unwrap_or_default().to_owned(),
            );
        }
        if later.len() == before {
            return Err(invalid(
                "integrity",
                "The tasks' parent links form a cycle.",
            ));
        }
        pending = later;
    }
    let mut dependencies = 0;
    for (from, to) in &payload.dependencies {
        if let (Some(f), Some(t)) = (task_ids.get(from), task_ids.get(to)) {
            tasks::add_dependency(
                tx,
                user,
                f,
                DependencyIn {
                    depends_on_task_id: t.clone(),
                },
            )?;
            dependencies += 1;
        }
    }

    // Decision records keep their version numbers, statuses and history order: nothing is re-approved. Evidence and
    // reviewed work point at what was carried, or at a marker that never resolves.
    let person = |id: &str| -> String { named.get(id).cloned().unwrap_or_default() };
    let broken = || {
        invalid(
            "integrity",
            "A decision record in the bundle is inconsistent.",
        )
    };
    let importer = one_line(&user.name);
    let mut decision_versions = 0;
    for d in &payload.decisions {
        let task_id = task_ids.get(&d.task_id).ok_or_else(broken)?;
        let mut seen: BTreeSet<i64> = BTreeSet::new();
        for v in &d.versions {
            let base_ok = v.base_version.is_none_or(|b| seen.contains(&b));
            if v.version < 1 || seen.last().is_some_and(|l| *l >= v.version) || !base_ok {
                return Err(broken());
            }
            seen.insert(v.version);
            let mut missing = 0;
            let evidence = v
                .evidence
                .iter()
                .map(|e| {
                    let dest = e.id.as_deref().and_then(|id| match e.kind {
                        DecisionLinkKind::Task => task_ids.get(id).cloned(),
                        DecisionLinkKind::Snapshot => artifact_ids.get(id).cloned(),
                    });
                    DecisionEvidence {
                        kind: e.kind,
                        id: dest.unwrap_or_else(|| {
                            missing += 1;
                            format!("{UNAVAILABLE_EVIDENCE}-{missing}")
                        }),
                    }
                })
                .collect();
            unavailable += missing;
            tx.insert_decision_version(&DecisionVersion {
                task_id: task_id.clone(),
                version: v.version,
                base_version: v.base_version,
                status: v.status,
                owner_id: person(&v.owner_user_id),
                outcome: resolve_markers(&v.outcome, &links, &mut unavailable),
                rationale: resolve_markers(&v.rationale, &links, &mut unavailable),
                evidence,
                review_date: v.review_date.clone(),
                created_by: person(&v.created_by_user_id),
                created_at: v.created_at,
                decided_by: v.decided_by_user_id.as_deref().map(person),
                decided_at: v.decided_at,
            })?;
            decision_versions += 1;
        }
        for r in &d.reviewed {
            let dest = match r.kind {
                DecisionLinkKind::Task => task_ids.get(&r.id),
                DecisionLinkKind::Snapshot => artifact_ids.get(r.id.as_str()),
            };
            let (Some(ref_id), true) = (dest, seen.contains(&r.version)) else {
                return Err(broken());
            };
            tx.insert_decision_ref(&DecisionRef {
                decision_task_id: task_id.clone(),
                ref_kind: r.kind,
                ref_id: ref_id.clone(),
                version: r.version,
                created_by: person(&r.created_by_user_id),
                created_at: r.created_at,
            })?;
        }
        tasks::add_comment(
            tx,
            user,
            task_id,
            from_json(json!({"body": format!(
                "Imported from a project file by {importer}. Who owned, wrote, decided and reviewed it is as the file says."
            )}))?,
        )?;
    }

    for u in &payload.project_updates {
        let by = manifest
            .identities
            .iter()
            .find(|i| i.source_user_id == u.author_user_id)
            .map_or("", |i| i.name.as_str());
        let lead = format!(
            "Imported by {importer} from a project file. The file says {} posted it on {}.",
            one_line(by),
            tasks::date_after(u.created_at, 0),
        );
        project_management::import_project_update(
            tx,
            user,
            &project.id,
            &lead,
            ProjectUpdateIn {
                health: u.health.clone(),
                title: u.title.clone(),
                body: resolve_markers(&u.body, &links, &mut unavailable),
                sync_project_health: Some(false),
            },
        )?;
    }

    let identities: Vec<Value> = manifest
        .identities
        .iter()
        .map(|i| json!({"sourceUserId": i.source_user_id, "name": i.name, "usedAs": i.used_as, "mappedTo": input.identity_map.get(&i.source_user_id).cloned().flatten()}))
        .collect();
    let receipt = json!({
        "exportId": manifest.export_id,
        "payloadSha256": manifest.payload_sha256,
        "source": manifest.source,
        "project": projects::project_json(&project, Some(ProjectRole::Manager.as_str().to_owned())),
        "moved": {
            "tasks": task_ids.len(), "milestones": milestone_ids.len(), "dependencies": dependencies,
            "projectUpdates": payload.project_updates.len(), "artifacts": artifacts.len(),
            "decisions": payload.decisions.len(),
        },
        "decisionVersions": decision_versions,
        "expected": manifest.counts,
        "artifacts": artifacts,
        "identities": identities,
        "lead": src.lead_user_id.as_ref().map(|l| json!({
            "sourceUserId": l,
            "mappedTo": input.identity_map.get(l).cloned().flatten(),
            "applied": lead.is_some(),
            "rule": LEAD_RULE,
        })),
        "notApplied": not_applied,
        "assigneesDropped": assignees_dropped,
        "unavailableLinks": manifest.unavailable_links + unavailable,
        "excluded": manifest.excluded,
        "grantsCarried": false,
        "alreadyImported": false,
    });
    tx.put_portal_setting(&key, &receipt.to_string())?;
    audit(
        tx,
        Some(&ws.org_id),
        Some(user),
        "project.import",
        "project",
        &project.id,
        json!({"exportId": manifest.export_id, "source": manifest.source, "moved": receipt["moved"], "decisionPeople": named}),
    )?;
    let mut out = receipt;
    out["access"] = access(tx, &project.id)?;
    Ok(out)
}

/// Who holds a role on the project itself. Workspace and organization admins of the destination also see it through
/// their own roles there, as with any project.
fn access(tx: &mut Tx<'_>, project_id: &str) -> MiniResult<Value> {
    let members: Vec<Value> = tx
        .scope_members(MemberScope::Project, project_id)?
        .into_iter()
        .map(|m| json!({"userId": m.user_id, "name": m.name, "role": m.role}))
        .collect();
    Ok(
        json!({"projectMembers": members, "inherited": "Destination workspace and organisation admins, by their own roles."}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const CARRIED: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const OTHER: &str = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

    fn carried() -> HashMap<String, String> {
        HashMap::from([(hash_token(CARRIED), "snap_1".to_owned())])
    }

    #[test]
    fn links_to_carried_artifacts_become_markers_and_the_rest_unavailable() {
        let text = format!(
            "See https://p.test/portal/v1/snapshots/{CARRIED} and (/portal/v1/snapshots/{OTHER}). Path /snapshots/short stays."
        );
        let mut unavailable = 0;
        let out = rewrite_links(&text, &carried(), &mut unavailable);
        assert_eq!(
            out,
            format!(
                "See {ARTIFACT_MARKER}snap_1]] and ({UNAVAILABLE}). Path /snapshots/short stays."
            )
        );
        assert_eq!(unavailable, 1);
        assert!(
            !out.contains(CARRIED) && !out.contains(OTHER),
            "link tokens never enter a bundle"
        );
    }

    #[test]
    fn markers_resolve_to_destination_links_or_unavailable() {
        let links = HashMap::from([(
            "snap_1".to_owned(),
            "https://dest.test/portal/v1/snapshots/NEW".to_owned(),
        )]);
        let mut unavailable = 0;
        let out = resolve_markers(
            &format!(
                "a {ARTIFACT_MARKER}snap_1]] b {ARTIFACT_MARKER}snap_9]] c {ARTIFACT_MARKER}open"
            ),
            &links,
            &mut unavailable,
        );
        assert_eq!(out, format!("a https://dest.test/portal/v1/snapshots/NEW b {UNAVAILABLE} c {ARTIFACT_MARKER}open"));
        assert_eq!(unavailable, 1);
    }

    fn bundle() -> Value {
        let payload = Payload {
            project: ProjectOut {
                name: "Launch".into(),
                description: String::new(),
                status: "active".into(),
                health: None,
                target_date: None,
                lead_user_id: None,
            },
            milestones: vec![],
            tasks: vec![TaskOut {
                id: "t1".into(),
                title: "Write the brief".into(),
                notes: String::new(),
                column_id: "todo".into(),
                due: None,
                labels: vec![],
                milestone_id: None,
                risk: "low".into(),
                parent_id: None,
                assignee_user_id: None,
            }],
            dependencies: vec![],
            project_updates: vec![],
            artifacts: vec![],
            decisions: vec![],
        };
        let manifest = Manifest {
            format: FORMAT.into(),
            version: VERSION,
            export_id: "pex_1".into(),
            created_at: 1,
            created_by: "Priya".into(),
            source: json!({}),
            payload_sha256: payload_sha256(&payload).unwrap(),
            counts: counts(&payload),
            identities: vec![],
            excluded: vec![],
            unavailable_links: 0,
        };
        json!({"manifest": manifest, "payload": payload})
    }

    fn code(r: MiniResult<(Manifest, Payload)>) -> String {
        let e = r.expect_err("rejected");
        e.detail
            .as_ref()
            .and_then(|d| d["code"].as_str())
            .unwrap_or_default()
            .to_owned()
    }

    #[test]
    fn verify_accepts_an_intact_bundle() {
        let (m, p) = verify(&bundle()).unwrap();
        assert_eq!((m.export_id.as_str(), p.tasks.len()), ("pex_1", 1));
    }

    #[test]
    fn payload_hash_is_over_sorted_keys_so_it_can_be_checked_from_the_file() {
        // Fails if serde_json's `preserve_order` is ever switched on, which would make the hash depend on struct order.
        assert_eq!(
            serde_json::to_string(&json!({"b": 1, "a": {"d": 2, "c": 3}})).unwrap(),
            r#"{"a":{"c":3,"d":2},"b":1}"#
        );
        let (_, p) = verify(&bundle()).unwrap();
        let from_file = serde_json::to_vec(&bundle()["payload"]).unwrap();
        assert_eq!(
            payload_sha256(&p).unwrap(),
            hex::encode(Sha256::digest(&from_file))
        );
    }

    #[test]
    fn verify_rejects_another_format_or_version() {
        let mut b = bundle();
        b["manifest"]["format"] = json!("mini.backup");
        assert_eq!(code(verify(&b)), "unsupported_manifest");
        let mut b = bundle();
        b["manifest"]["version"] = json!(VERSION + 1);
        assert_eq!(code(verify(&b)), "unsupported_manifest");
    }

    #[test]
    fn verify_rejects_a_changed_payload_or_count() {
        let mut b = bundle();
        b["payload"]["tasks"][0]["title"] = json!("Changed in transit");
        assert_eq!(code(verify(&b)), "integrity");
        let mut b = bundle();
        b["manifest"]["counts"]["tasks"] = json!(2);
        assert_eq!(code(verify(&b)), "integrity");
        let mut b = bundle();
        b["payload"]["tasks"][0]["secret"] = json!("smuggled");
        assert_eq!(
            code(verify(&b)),
            "integrity",
            "unknown payload fields are refused"
        );
    }

    #[test]
    fn verify_rejects_oversized_bundle_with_too_large() {
        const { assert!(MAX_IMPORT_BODY_BYTES > MAX_BUNDLE_BYTES) };
        let mut b = bundle();
        b["payload"]["artifacts"] = json!([{
            "id": "snap_huge",
            "title": "Huge",
            "kind": "report",
            "content": "a".repeat(MAX_BUNDLE_BYTES + 1),
        }]);
        let err = verify(&b).expect_err("oversized bundle must be rejected");
        assert!(is_too_large(&err), "unexpected error: {err:?}");
        let detail = err.detail.as_ref().unwrap();
        assert_eq!(detail["maxBytes"], MAX_BUNDLE_BYTES);
        assert!(detail["bytes"].as_u64().unwrap() as usize > MAX_BUNDLE_BYTES);
    }
}
