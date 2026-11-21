//! Release readiness decision records (Prompt 60): the pure model and rules. No storage here; the Tx-using service is
//! `service::release_decision`.
//!
//! A record joins exactly two teams (workspaces of one org). Each team's lead brings items (accepted deliverables, check
//! results, explicit risks, evidence links). Every change to the items is a new, immutable *version* with a content hash.
//! A sign-off and a decision name the version and hash the lead saw. When both leads have decided on the same version
//! the record freezes at that version; nothing about it can change afterwards. Nothing here ships or deploys anything.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const KINDS: &[&str] = &["artifact", "check", "risk", "evidence"];
pub const MAX_ITEMS: usize = 200;
pub const MAX_TEXT: usize = 2000;
pub const CHOICES: &[&str] = &["proceed", "hold"];

/// The narrowest reference a record needs from an accepted deliverable (Prompt 55, which is not in this checkout). Prompt 55
/// will map its accepted deliverables onto this: an id, the contributing team, the content hash or version that was
/// accepted, and the accepted flag. Only `accepted: true` deliverables are admitted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptedDeliverable {
    pub id: String,
    /// Filled by the server from the caller's team; a client value is ignored.
    #[serde(default)]
    pub team_id: String,
    pub content_hash: String,
    pub accepted: bool,
}

/// What a lead submits. `id` is the lead's stable key for the item: sending it again replaces it with a new version.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemIn {
    pub id: String,
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub detail: String,
    /// check: pass | fail | pending. risk: open | mitigated | accepted. evidence: live | revoked. artifact: ignored.
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub deliverable: Option<AcceptedDeliverable>,
    /// Evidence that is a Portal snapshot link: revoking or expiring the snapshot shows here as a revoked link.
    #[serde(default)]
    pub snapshot_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub kind: String,
    pub team_id: String,
    pub title: String,
    pub detail: String,
    pub status: String,
    pub deliverable: Option<AcceptedDeliverable>,
    pub snapshot_id: Option<String>,
}

fn text(label: &str, v: &str, required: bool) -> Result<String, String> {
    let v = v.trim();
    if (required && v.is_empty()) || v.chars().count() > MAX_TEXT || v.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t')) {
        return Err(format!("{label} must be {}up to {MAX_TEXT} characters.", if required { "1 to " } else { "" }));
    }
    Ok(v.to_string())
}

/// Validates one submitted item for `team_id`. The `Err` is a message for an invalid-input response.
pub fn build_item(i: ItemIn, team_id: &str) -> Result<Item, String> {
    let id = i.id.trim().to_string();
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) {
        return Err("An item id is 1 to 64 letters, digits, '-', '_' or '.'.".into());
    }
    if !KINDS.contains(&i.kind.as_str()) {
        return Err(format!("kind must be one of {}.", KINDS.join(", ")));
    }
    let title = text("title", &i.title, true)?;
    let detail = text("detail", &i.detail, false)?;
    let allowed: &[&str] = match i.kind.as_str() {
        "check" => &["pass", "fail", "pending"],
        "risk" => &["open", "mitigated", "accepted"],
        "evidence" => &["live", "revoked"],
        _ => &["accepted"],
    };
    let status = match i.status.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None if i.kind == "artifact" => "accepted".to_string(),
        // A risk has to be stated: an unspecified one is open, never silently fine.
        None if i.kind == "risk" => "open".to_string(),
        None => return Err(format!("A {} needs a status ({}).", i.kind, allowed.join(", "))),
        Some(s) if allowed.contains(&s) => s.to_string(),
        Some(_) => return Err(format!("A {} status is one of {}.", i.kind, allowed.join(", "))),
    };
    let deliverable = match (i.kind.as_str(), i.deliverable) {
        ("artifact", Some(mut d)) => {
            if d.id.trim().is_empty() || d.content_hash.trim().is_empty() {
                return Err("An artifact needs the deliverable id and the content hash or version that was accepted.".into());
            }
            if !d.accepted {
                return Err("Only accepted deliverables can enter a readiness record.".into());
            }
            d.team_id = team_id.to_string();
            Some(d)
        }
        ("artifact", None) => return Err("An artifact needs its accepted deliverable.".into()),
        (_, Some(_)) => return Err("Only an artifact carries a deliverable.".into()),
        (_, None) => None,
    };
    let snapshot_id = i.snapshot_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    if snapshot_id.is_some() && i.kind != "evidence" {
        return Err("Only evidence links to a snapshot.".into());
    }
    Ok(Item { id, kind: i.kind, team_id: team_id.to_string(), title, detail, status, deliverable, snapshot_id })
}

fn sha(s: &str) -> String {
    hex::encode(Sha256::digest(s.as_bytes()))
}

/// Hash of one item: its serialized form (field order is fixed by the struct).
pub fn item_hash(i: &Item) -> String {
    sha(&serde_json::to_string(i).unwrap_or_default())
}

/// Hash of a version's items: ids sorted, each with its item hash. Reordering the list does not change it.
pub fn version_hash(items: &[Item]) -> String {
    let map: BTreeMap<&str, String> = items.iter().map(|i| (i.id.as_str(), item_hash(i))).collect();
    sha(&map.iter().map(|(k, v)| format!("{k}:{v}")).collect::<Vec<_>>().join("\n"))
}

/// Per-item hashes, as a sign-off stores them: exactly what the reviewer saw.
pub fn seen_items(items: &[Item]) -> BTreeMap<String, String> {
    items.iter().map(|i| (i.id.clone(), item_hash(i))).collect()
}

/// Items upserted over `base`, sorted by id.
pub fn merge_items(base: &[Item], changes: Vec<Item>) -> Vec<Item> {
    let mut map: BTreeMap<String, Item> = base.iter().map(|i| (i.id.clone(), i.clone())).collect();
    for c in changes {
        map.insert(c.id.clone(), c);
    }
    map.into_values().collect()
}

/// What is still open in a version: failing or pending checks, open risks, revoked evidence.
#[derive(Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Unresolved {
    pub failing_checks: Vec<String>,
    pub pending_checks: Vec<String>,
    pub open_risks: Vec<String>,
    pub revoked_evidence: Vec<String>,
}

pub fn unresolved(items: &[Item]) -> Unresolved {
    let pick = |kind: &str, status: &str| items.iter().filter(|i| i.kind == kind && i.status == status).map(|i| i.id.clone()).collect();
    Unresolved {
        failing_checks: pick("check", "fail"),
        pending_checks: pick("check", "pending"),
        open_risks: pick("risk", "open"),
        revoked_evidence: pick("evidence", "revoked"),
    }
}

/// The outcome once both leads decided: `proceed` only when both did; any Hold, or a split, holds.
pub fn outcome(a: &str, b: &str) -> &'static str {
    if a == "proceed" && b == "proceed" {
        "proceed"
    } else {
        "hold"
    }
}

/// How the two teams stand on a version, for display: `pending` (fewer than two decided), `proceed`, `hold` or `split`.
pub fn agreement(choices: &[&str]) -> &'static str {
    match choices {
        [a, b] if a == b => if *a == "proceed" { "proceed" } else { "hold" },
        [_, _] => "split",
        _ => "pending",
    }
}

#[derive(Debug, Clone)]
pub struct RecordRow {
    pub id: String,
    pub org_id: String,
    pub title: String,
    pub workspace_a: String,
    pub workspace_b: String,
    pub created_by: String,
    pub created_at: i64,
    pub frozen_version: Option<i64>,
    pub frozen_at: Option<i64>,
    pub outcome: Option<String>,
}

#[derive(Debug, Clone)]
pub struct VersionRow {
    pub record_id: String,
    pub version: i64,
    pub content_hash: String,
    pub items_json: String,
    pub reason: String,
    pub created_by: String,
    pub created_at: i64,
}

/// A sign-off (`kind == "signoff"`) or a decision (`kind == "decision"`, with `choice`), tied to the version and hashes seen.
#[derive(Debug, Clone)]
pub struct ActionRow {
    pub id: String,
    pub record_id: String,
    pub version: i64,
    pub workspace_id: String,
    pub kind: String,
    pub choice: Option<String>,
    pub user_id: String,
    pub seen_hash: String,
    pub seen_items_json: String,
    pub note: String,
    pub created_at: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(id: &str, kind: &str, status: Option<&str>) -> ItemIn {
        ItemIn { id: id.into(), kind: kind.into(), title: "t".into(), detail: String::new(), status: status.map(String::from), deliverable: None, snapshot_id: None }
    }

    #[test]
    fn items_are_validated_per_kind() {
        assert_eq!(build_item(input("c1", "check", Some("fail")), "w").unwrap().status, "fail");
        assert!(build_item(input("c1", "check", None), "w").is_err());
        assert!(build_item(input("c1", "check", Some("open")), "w").is_err());
        assert_eq!(build_item(input("r1", "risk", None), "w").unwrap().status, "open");
        assert!(build_item(input("bad id", "risk", None), "w").is_err());
        assert!(build_item(input("a1", "artifact", None), "w").is_err());
        let mut a = input("a1", "artifact", None);
        a.deliverable = Some(AcceptedDeliverable { id: "d".into(), team_id: "spoofed".into(), content_hash: "h".into(), accepted: false });
        assert!(build_item(a.clone(), "w").is_err());
        a.deliverable.as_mut().unwrap().accepted = true;
        let item = build_item(a, "w").unwrap();
        assert_eq!(item.deliverable.unwrap().team_id, "w", "the team comes from the caller");
        let mut e = input("e1", "evidence", Some("live"));
        e.snapshot_id = Some("snap".into());
        assert!(build_item(e, "w").is_ok());
        let mut c = input("c2", "check", Some("pass"));
        c.snapshot_id = Some("snap".into());
        assert!(build_item(c, "w").is_err());
    }

    #[test]
    fn hashes_ignore_order_and_see_every_change() {
        let a = build_item(input("a", "check", Some("pass")), "w").unwrap();
        let b = build_item(input("b", "risk", None), "w").unwrap();
        assert_eq!(version_hash(&[a.clone(), b.clone()]), version_hash(&[b.clone(), a.clone()]));
        let mut a2 = a.clone();
        a2.status = "fail".into();
        assert_ne!(version_hash(&[a, b.clone()]), version_hash(&[a2, b]));
    }

    #[test]
    fn outcome_needs_both_to_proceed() {
        assert_eq!(outcome("proceed", "proceed"), "proceed");
        assert_eq!(outcome("proceed", "hold"), "hold");
        assert_eq!(outcome("hold", "hold"), "hold");
        assert_eq!(agreement(&["proceed", "hold"]), "split");
        assert_eq!(agreement(&["hold"]), "pending");
    }

    #[test]
    fn unresolved_lists_what_is_still_open() {
        let items = vec![
            build_item(input("c1", "check", Some("fail")), "w").unwrap(),
            build_item(input("c2", "check", Some("pass")), "w").unwrap(),
            build_item(input("r1", "risk", Some("open")), "w").unwrap(),
            build_item(input("r2", "risk", Some("mitigated")), "w").unwrap(),
            build_item(input("e1", "evidence", Some("revoked")), "w").unwrap(),
        ];
        let u = unresolved(&items);
        assert_eq!((u.failing_checks, u.open_risks, u.revoked_evidence), (vec!["c1".into()], vec!["r1".into()], vec!["e1".into()]));
    }
}
