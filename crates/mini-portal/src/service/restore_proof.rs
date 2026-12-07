//! Operator-recorded restore evidence, separate from the current backup's creation evidence.
use super::{audit, conflict};
use crate::model::User;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const KEY: &str = "last_portal_restore_proof_v1";
const MAX_AGE_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS: i64 = 60 * 1000;
const CHECKS: [&str; 4] = [
    "archive_identity",
    "isolated_start",
    "point_in_time_task",
    "teammate_session",
];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupIdentity {
    schema_version: u32,
    backup_id: String,
    taken_at: i64,
    content_sha256: String,
}
impl BackupIdentity {
    pub fn valid(&self) -> bool {
        self.schema_version == 1
            && self.taken_at > 0
            && lower_hex(&self.backup_id, 32)
            && lower_hex(&self.content_sha256, 64)
    }

    pub fn content_sha256(&self) -> &str {
        &self.content_sha256
    }

    fn matches(&self, proof: &Proof) -> bool {
        self.backup_id == proof.backup_id
            && self.content_sha256 == proof.content_sha256
            && proof.checked_at >= self.taken_at
    }
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Proof {
    schema_version: u32,
    backup_id: String,
    content_sha256: String,
    checked_at: i64,
    portal_binary_sha256: String,
    outcome: String,
    checks: Vec<String>,
}

fn lower_hex(text: &str, n: usize) -> bool {
    text.len() == n
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn last(tx: &mut dyn Tx) -> MiniResult<Option<Proof>> {
    tx.portal_setting(KEY)?
        .map(|text| {
            serde_json::from_str(&text)
                .map_err(|_| MiniError::internal("Stored restore evidence is unreadable."))
        })
        .transpose()
}

pub fn record(
    tx: &mut dyn Tx,
    user: &User,
    current: Option<&BackupIdentity>,
    mut proof: Proof,
    now: i64,
) -> MiniResult<Value> {
    perm::require(tx, user, Perm::Operate, &Target::Portal)?;
    let old_count = proof.checks.len();
    proof.checks.sort();
    proof.checks.dedup();
    if proof.schema_version != 1
        || !lower_hex(&proof.backup_id, 32)
        || !lower_hex(&proof.content_sha256, 64)
        || !lower_hex(&proof.portal_binary_sha256, 64)
        || !(1..=now.saturating_add(CLOCK_SKEW_MS)).contains(&proof.checked_at)
        || !matches!(proof.outcome.as_str(), "passed" | "failed")
        || old_count != proof.checks.len()
        || proof.checks.iter().any(|v| !CHECKS.contains(&v.as_str()))
        || (proof.outcome == "passed" && proof.checks.len() != CHECKS.len())
    {
        return Err(MiniError::invalid("Restore evidence needs a supported version, backup identity, tested binary digest, observation time and named check results."));
    }
    if !current.is_some_and(|b| b.matches(&proof)) {
        return Err(conflict(
            "This rehearsal does not match the current recorded backup.",
        ));
    }
    if let Some(old) = last(tx)? {
        if proof == old {
            return Ok(json!({"changed": false}));
        }
        if proof.checked_at <= old.checked_at {
            return Err(conflict(
                "A newer or conflicting restore rehearsal is already recorded.",
            ));
        }
    }
    let stored = serde_json::to_string(&proof)
        .map_err(|_| MiniError::internal("Could not serialize restore evidence."))?;
    tx.put_portal_setting(KEY, &stored)?;
    audit(
        tx,
        None,
        Some(user),
        "health.restore_proof",
        "portal",
        "portal",
        json!({"backupId": proof.backup_id, "checkedAt": proof.checked_at, "outcome": proof.outcome}),
    )?;
    Ok(json!({"changed": true}))
}

pub fn summary(tx: &mut dyn Tx, current: Option<&BackupIdentity>, now: i64) -> MiniResult<Value> {
    let proof = last(tx)?;
    let matching = current
        .zip(proof.as_ref())
        .is_some_and(|(backup, attempt)| backup.matches(attempt));
    let status = if !matching {
        "neverRehearsed"
    } else if proof.as_ref().is_some_and(|r| r.outcome == "failed") {
        "failed"
    } else if proof
        .as_ref()
        .is_some_and(|r| now.saturating_sub(r.checked_at) > MAX_AGE_MS)
    {
        "stale"
    } else {
        "verified"
    };
    let latest = proof.map(|r| {
        json!({
            "backupId": r.backup_id, "checkedAt": r.checked_at, "outcome": r.outcome,
            "portalBinarySha256": r.portal_binary_sha256, "checks": r.checks,
        })
    });
    Ok(
        json!({"status": status, "currentBackupId": current.map(|b| &b.backup_id),
        "lastRehearsal": latest, "freshWithinMs": MAX_AGE_MS}),
    )
}
