//! The immutable P106 rehearsal publication and its author-scoped request receipt.
use super::SqliteTx;
pub(super) use crate::service::agent_services::rehearsals::{Publication, ReviewDirection, ReviewSummary};
use mini_contract::MiniResult;
use rusqlite::{params, types::Type, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS service_rehearsal_publications (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL,
  service_revision INTEGER NOT NULL,
  provider_workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  reviewer_workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  reviewer_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  UNIQUE(service_id, author_id, request_id),
  FOREIGN KEY(service_id, service_revision) REFERENCES agent_service_revisions(id, revision) ON DELETE CASCADE
);
CREATE TRIGGER IF NOT EXISTS service_rehearsal_publication_immutable BEFORE UPDATE ON service_rehearsal_publications
  BEGIN SELECT RAISE(ABORT, 'rehearsal_publication_immutable'); END;
"#;

const COLS: &str = "id,service_id,service_revision,provider_workspace_id,reviewer_workspace_id,author_id,reviewer_id,request_id,snapshot_json";

fn row(r: &Row) -> rusqlite::Result<Publication> {
    let body: String = r.get(8)?;
    let snapshot = serde_json::from_str(&body)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(8, Type::Text, Box::new(e)))?;
    Ok(Publication {
        id: r.get(0)?,
        service_id: r.get(1)?,
        revision: r.get(2)?,
        provider_workspace_id: r.get(3)?,
        reviewer_workspace_id: r.get(4)?,
        author_id: r.get(5)?,
        reviewer_id: r.get(6)?,
        request_id: r.get(7)?,
        snapshot,
    })
}

pub(super) fn insert(tx: &mut SqliteTx<'_>, r: &Publication) -> MiniResult<()> {
    tx.exec(
        &format!("INSERT INTO service_rehearsal_publications({COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)"),
        params![r.id, r.service_id, r.revision, r.provider_workspace_id, r.reviewer_workspace_id,
            r.author_id, r.reviewer_id, r.request_id, r.snapshot.to_string()],
    )?;
    Ok(())
}

pub(super) fn get(tx: &mut SqliteTx<'_>, id: &str) -> MiniResult<Option<Publication>> {
    tx.one(
        &format!("SELECT {COLS} FROM service_rehearsal_publications WHERE id=?1"),
        [id],
        row,
    )
}

pub(super) fn by_request(
    tx: &mut SqliteTx<'_>,
    service: &str,
    author: &str,
    request: &str,
) -> MiniResult<Option<Publication>> {
    tx.one(
        &format!("SELECT {COLS} FROM service_rehearsal_publications WHERE service_id=?1 AND author_id=?2 AND request_id=?3"),
        params![service, author, request], row,
    )
}

pub(super) const DECISIONS_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS service_rehearsal_decisions (
  publication_id TEXT PRIMARY KEY NOT NULL REFERENCES service_rehearsal_publications(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('acknowledge','request_changes')),
  recorded_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS service_rehearsal_decision_immutable BEFORE UPDATE ON service_rehearsal_decisions
  BEGIN SELECT RAISE(ABORT, 'rehearsal_decision_immutable'); END;
"#;

pub(super) fn decision(tx: &mut SqliteTx<'_>, id: &str) -> MiniResult<Option<(String, i64, Option<String>)>> {
    tx.one(
        "SELECT decision,recorded_at,feedback FROM service_rehearsal_decisions WHERE publication_id=?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
}

pub(super) fn insert_decision(tx: &mut SqliteTx<'_>, id: &str, action: &str, at: i64, feedback: Option<&str>) -> MiniResult<()> {
    tx.exec(
        "INSERT INTO service_rehearsal_decisions(publication_id,decision,recorded_at,feedback) VALUES (?1,?2,?3,?4)",
        params![id, action, at, feedback],
    )?;
    Ok(())
}

pub(super) const DISCOVERY_INDEXES: &str = r#"
CREATE INDEX IF NOT EXISTS service_rehearsal_sent
  ON service_rehearsal_publications(provider_workspace_id, author_id, json_extract(snapshot_json,'$.publishedAt') DESC, id DESC);
CREATE INDEX IF NOT EXISTS service_rehearsal_received
  ON service_rehearsal_publications(reviewer_workspace_id, reviewer_id, json_extract(snapshot_json,'$.publishedAt') DESC, id DESC);
"#;

pub(super) fn summaries(
    tx: &mut SqliteTx<'_>, direction: ReviewDirection, ws: &str, actor: &str,
    before_at: i64, before_id: &str, limit: i64,
) -> MiniResult<Vec<ReviewSummary>> {
    let (workspace_col, actor_col, other_name) = match direction {
        ReviewDirection::Sent => ("provider_workspace_id", "author_id", "$.reviewerWorkspace.name"),
        ReviewDirection::Received => ("reviewer_workspace_id", "reviewer_id", "$.providerWorkspace.name"),
    };
    // The explicit upper bound lets SQLite seek into the timestamp expression index.
    tx.many(&format!(
        "SELECT p.id,p.service_id,p.service_revision,json_extract(p.snapshot_json,'$.publishedAt') AS published_at,
          json_extract(p.snapshot_json,'$.service.name'),json_extract(p.snapshot_json,'{other_name}'),d.decision,
          substr(json_extract(p.snapshot_json,'$.comparisonDigest'),1,12)
         FROM service_rehearsal_publications p
         LEFT JOIN service_rehearsal_decisions d ON d.publication_id=p.id
         WHERE p.{workspace_col}=?1 AND p.{actor_col}=?2
           AND json_extract(p.snapshot_json,'$.publishedAt') <= ?3
           AND (json_extract(p.snapshot_json,'$.publishedAt'),p.id) < (?3,?4)
         ORDER BY published_at DESC,p.id DESC LIMIT ?5"
    ), params![ws,actor,before_at,before_id,limit], |r| Ok(ReviewSummary {
        id: r.get(0)?,
        service_id: r.get(1)?,
        revision: r.get(2)?,
        published_at: r.get(3)?,
        service_name: r.get(4)?,
        other_workspace_name: r.get(5)?,
        decision: r.get(6)?,
        digest_hint: r.get(7)?,
    }))
}
