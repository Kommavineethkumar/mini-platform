//! SQLite side of [`PoolTx`]. Included from `store/sqlite.rs` as a child module (`#[path]`), so it uses that module's
//! private `SqliteTx` helpers without widening their visibility.

use super::store::{ClosedSubmission, GrantRow, JobRow, PoolRow, RunnerRow, SubmissionReceipt};
use crate::store::sqlite::SqliteTx;
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(crate) const MIGRATION_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS compute_pools(
  id TEXT PRIMARY KEY, owner_org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL,
  status TEXT NOT NULL, max_queue INTEGER NOT NULL, lease_ms INTEGER NOT NULL,
  tick INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS compute_pools_owner ON compute_pools(owner_org_id);
CREATE TABLE IF NOT EXISTS compute_grants(
  pool_id TEXT NOT NULL REFERENCES compute_pools(id) ON DELETE CASCADE,
  team_org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  max_concurrent INTEGER NOT NULL, max_queued INTEGER NOT NULL, terms_ref TEXT,
  last_served_tick INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  PRIMARY KEY(pool_id, team_org_id));
CREATE INDEX IF NOT EXISTS compute_grants_team ON compute_grants(team_org_id);
CREATE TABLE IF NOT EXISTS compute_runners(
  id TEXT PRIMARY KEY, pool_id TEXT NOT NULL REFERENCES compute_pools(id) ON DELETE CASCADE, name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL, kinds TEXT NOT NULL, dirty_job_id TEXT,
  last_seen INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS compute_runners_pool ON compute_runners(pool_id);
CREATE TABLE IF NOT EXISTS compute_jobs(
  id TEXT PRIMARY KEY, pool_id TEXT NOT NULL REFERENCES compute_pools(id) ON DELETE CASCADE,
  team_org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, submitted_by TEXT NOT NULL,
  kind TEXT NOT NULL, input TEXT NOT NULL, input_hash TEXT NOT NULL, state TEXT NOT NULL, seq INTEGER NOT NULL,
  runner_id TEXT, lease_hash TEXT, lease_expires_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL, result TEXT, error TEXT, cleaned_at INTEGER,
  created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER);
CREATE INDEX IF NOT EXISTS compute_jobs_pool_state ON compute_jobs(pool_id, state, seq);
CREATE INDEX IF NOT EXISTS compute_jobs_team ON compute_jobs(team_org_id, created_at);
CREATE INDEX IF NOT EXISTS compute_jobs_lease ON compute_jobs(lease_expires_at) WHERE state = 'leased';
"#;

pub(crate) const SUBMISSION_RECEIPTS_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS compute_submission_receipts(
  pool_id TEXT NOT NULL REFERENCES compute_pools(id) ON DELETE CASCADE,
  team_org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  job_id TEXT NOT NULL REFERENCES compute_jobs(id) ON DELETE CASCADE,
  admitted_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  PRIMARY KEY(pool_id, team_org_id, actor_id, submission_id), UNIQUE(actor_id, submission_id));
"#;

pub(crate) const SUBMISSION_CLOSURES_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS compute_submission_closures(
  pool_id TEXT NOT NULL REFERENCES compute_pools(id) ON DELETE CASCADE,
  team_org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL, closed_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  PRIMARY KEY(pool_id, team_org_id, actor_id, submission_id), UNIQUE(actor_id, submission_id));
"#;

const POOL_COLS: &str = "id, owner_org_id, name, status, max_queue, lease_ms, tick, created_at";
fn pool_row(r: &Row) -> rusqlite::Result<PoolRow> {
    Ok(PoolRow { id: r.get(0)?, owner_org_id: r.get(1)?, name: r.get(2)?, status: r.get(3)?, max_queue: r.get(4)?, lease_ms: r.get(5)?, tick: r.get(6)?, created_at: r.get(7)? })
}

const GRANT_COLS: &str = "pool_id, team_org_id, max_concurrent, max_queued, terms_ref, last_served_tick, created_at";
fn grant_row(r: &Row) -> rusqlite::Result<GrantRow> {
    Ok(GrantRow { pool_id: r.get(0)?, team_org_id: r.get(1)?, max_concurrent: r.get(2)?, max_queued: r.get(3)?, terms_ref: r.get(4)?, last_served_tick: r.get(5)?, created_at: r.get(6)? })
}

const RUNNER_COLS: &str = "id, pool_id, name, token_hash, status, kinds, dirty_job_id, last_seen, created_at";
fn runner_row(r: &Row) -> rusqlite::Result<RunnerRow> {
    let kinds: String = r.get(5)?;
    Ok(RunnerRow {
        id: r.get(0)?,
        pool_id: r.get(1)?,
        name: r.get(2)?,
        token_hash: r.get(3)?,
        status: r.get(4)?,
        kinds: serde_json::from_str(&kinds).unwrap_or_default(),
        dirty_job_id: r.get(6)?,
        last_seen: r.get(7)?,
        created_at: r.get(8)?,
    })
}

const JOB_COLS: &str = "id, pool_id, team_org_id, submitted_by, kind, input, input_hash, state, seq, runner_id, lease_hash, lease_expires_at, attempts, max_attempts, result, error, cleaned_at, created_at, started_at, finished_at";
fn job_row(r: &Row) -> rusqlite::Result<JobRow> {
    Ok(JobRow {
        id: r.get(0)?,
        pool_id: r.get(1)?,
        team_org_id: r.get(2)?,
        submitted_by: r.get(3)?,
        kind: r.get(4)?,
        input: r.get(5)?,
        input_hash: r.get(6)?,
        state: r.get(7)?,
        seq: r.get(8)?,
        runner_id: r.get(9)?,
        lease_hash: r.get(10)?,
        lease_expires_at: r.get(11)?,
        attempts: r.get(12)?,
        max_attempts: r.get(13)?,
        result: r.get(14)?,
        error: r.get(15)?,
        cleaned_at: r.get(16)?,
        created_at: r.get(17)?,
        started_at: r.get(18)?,
        finished_at: r.get(19)?,
    })
}

impl SqliteTx<'_> {
    pub fn pool_insert(&mut self, p: &PoolRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO compute_pools({POOL_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)"),
            params![p.id, p.owner_org_id, p.name, p.status, p.max_queue, p.lease_ms, p.tick, p.created_at],
        )?;
        Ok(())
    }
    pub fn pool_get(&mut self, id: &str) -> MiniResult<Option<PoolRow>> {
        self.one(&format!("SELECT {POOL_COLS} FROM compute_pools WHERE id = ?1"), [id], pool_row)
    }
    pub fn pools_owned_by(&mut self, org_id: &str) -> MiniResult<Vec<PoolRow>> {
        self.many(&format!("SELECT {POOL_COLS} FROM compute_pools WHERE owner_org_id = ?1 ORDER BY created_at, id"), [org_id], pool_row)
    }
    pub fn fixture_pool_choices(&mut self, org: &str, limit: i64) -> MiniResult<Vec<(String, String)>> {
        self.many(
            "SELECT p.id,p.name FROM compute_pools p JOIN compute_grants g ON g.pool_id=p.id
             WHERE p.owner_org_id=?1 AND g.team_org_id=?1 AND p.status='open'
             ORDER BY p.name,p.id LIMIT ?2", params![org,limit], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    pub fn pools_granted_to(&mut self, team_org_id: &str) -> MiniResult<Vec<PoolRow>> {
        self.many(
            &format!("SELECT {POOL_COLS} FROM compute_pools WHERE id IN (SELECT pool_id FROM compute_grants WHERE team_org_id = ?1) ORDER BY created_at, id"),
            [team_org_id],
            pool_row,
        )
    }
    pub fn pool_set_status(&mut self, id: &str, status: &str) -> MiniResult<()> {
        self.exec("UPDATE compute_pools SET status = ?2 WHERE id = ?1", params![id, status])?;
        Ok(())
    }
    pub fn pool_next_tick(&mut self, id: &str) -> MiniResult<i64> {
        self.exec("UPDATE compute_pools SET tick = tick + 1 WHERE id = ?1", [id])?;
        Ok(self.one("SELECT tick FROM compute_pools WHERE id = ?1", [id], |r| r.get(0))?.unwrap_or(0))
    }
    pub fn pool_next_seq(&mut self, id: &str) -> MiniResult<i64> {
        self.exec("UPDATE compute_pools SET seq = seq + 1 WHERE id = ?1", [id])?;
        Ok(self.one("SELECT seq FROM compute_pools WHERE id = ?1", [id], |r| r.get(0))?.unwrap_or(0))
    }

    pub fn grant_put(&mut self, g: &GrantRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO compute_grants(pool_id, team_org_id, max_concurrent, max_queued, terms_ref, last_served_tick, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7)
             ON CONFLICT(pool_id, team_org_id) DO UPDATE SET max_concurrent = excluded.max_concurrent, max_queued = excluded.max_queued, terms_ref = excluded.terms_ref",
            params![g.pool_id, g.team_org_id, g.max_concurrent, g.max_queued, g.terms_ref, g.last_served_tick, g.created_at],
        )?;
        Ok(())
    }
    pub fn grant_get(&mut self, pool_id: &str, team_org_id: &str) -> MiniResult<Option<GrantRow>> {
        self.one(&format!("SELECT {GRANT_COLS} FROM compute_grants WHERE pool_id = ?1 AND team_org_id = ?2"), params![pool_id, team_org_id], grant_row)
    }
    pub fn grants_for_pool(&mut self, pool_id: &str) -> MiniResult<Vec<GrantRow>> {
        self.many(&format!("SELECT {GRANT_COLS} FROM compute_grants WHERE pool_id = ?1 ORDER BY created_at, team_org_id"), [pool_id], grant_row)
    }
    pub fn grant_delete(&mut self, pool_id: &str, team_org_id: &str) -> MiniResult<bool> {
        Ok(self.exec("DELETE FROM compute_grants WHERE pool_id = ?1 AND team_org_id = ?2", params![pool_id, team_org_id])? > 0)
    }
    pub fn grant_serve(&mut self, pool_id: &str, team_org_id: &str, tick: i64) -> MiniResult<()> {
        self.exec("UPDATE compute_grants SET last_served_tick = ?3 WHERE pool_id = ?1 AND team_org_id = ?2", params![pool_id, team_org_id, tick])?;
        Ok(())
    }

    pub fn runner_insert(&mut self, r: &RunnerRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO compute_runners({RUNNER_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)"),
            params![r.id, r.pool_id, r.name, r.token_hash, r.status, serde_json::to_string(&r.kinds).unwrap_or_else(|_| "[]".into()), r.dirty_job_id, r.last_seen, r.created_at],
        )?;
        Ok(())
    }
    pub fn runner_get(&mut self, id: &str) -> MiniResult<Option<RunnerRow>> {
        self.one(&format!("SELECT {RUNNER_COLS} FROM compute_runners WHERE id = ?1"), [id], runner_row)
    }
    pub fn runner_by_token_hash(&mut self, hash: &str) -> MiniResult<Option<RunnerRow>> {
        self.one(&format!("SELECT {RUNNER_COLS} FROM compute_runners WHERE token_hash = ?1"), [hash], runner_row)
    }
    pub fn runners_for_pool(&mut self, pool_id: &str) -> MiniResult<Vec<RunnerRow>> {
        self.many(&format!("SELECT {RUNNER_COLS} FROM compute_runners WHERE pool_id = ?1 ORDER BY created_at, id"), [pool_id], runner_row)
    }
    pub fn runner_update(&mut self, r: &RunnerRow) -> MiniResult<()> {
        self.exec(
            "UPDATE compute_runners SET status = ?2, kinds = ?3, dirty_job_id = ?4, last_seen = ?5 WHERE id = ?1",
            params![r.id, r.status, serde_json::to_string(&r.kinds).unwrap_or_else(|_| "[]".into()), r.dirty_job_id, r.last_seen],
        )?;
        Ok(())
    }

    pub fn submission_receipt(&mut self, actor: &str, id: &str, now: i64) -> MiniResult<Option<SubmissionReceipt>> {
        self.one("SELECT pool_id,team_org_id,request_hash,job_id,admitted_at FROM compute_submission_receipts
            WHERE actor_id=?1 AND submission_id=?2 AND expires_at>?3", params![actor, id, now],
            |r| Ok(SubmissionReceipt { pool_id: r.get(0)?, team_org_id: r.get(1)?, request_hash: r.get(2)?, job_id: r.get(3)?, admitted_at: r.get(4)? }))
    }

    pub fn closed_submission(&mut self, actor: &str, id: &str, now: i64) -> MiniResult<Option<ClosedSubmission>> {
        self.one("SELECT pool_id,team_org_id,closed_at FROM compute_submission_closures
            WHERE actor_id=?1 AND submission_id=?2 AND expires_at>?3", params![actor, id, now],
            |r| Ok(ClosedSubmission { pool_id: r.get(0)?, team_org_id: r.get(1)?, closed_at: r.get(2)? }))
    }

    pub fn insert_closed_submission(&mut self, actor: &str, id: &str, closed: &ClosedSubmission, expires_at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO compute_submission_closures(pool_id,team_org_id,actor_id,submission_id,closed_at,expires_at)
            VALUES (?1,?2,?3,?4,?5,?6)",
            params![closed.pool_id, closed.team_org_id, actor, id, closed.closed_at, expires_at])?;
        Ok(())
    }

    pub fn prune_and_count_submission_receipts(&mut self, pool: &str, team: &str, actor: &str, now: i64) -> MiniResult<i64> {
        self.exec("DELETE FROM compute_submission_receipts WHERE pool_id=?1 AND team_org_id=?2 AND actor_id=?3 AND expires_at<=?4",
            params![pool, team, actor, now])?;
        self.exec("DELETE FROM compute_submission_closures WHERE pool_id=?1 AND team_org_id=?2 AND actor_id=?3 AND expires_at<=?4",
            params![pool, team, actor, now])?;
        Ok(self.one("SELECT
            (SELECT COUNT(*) FROM compute_submission_receipts WHERE pool_id=?1 AND team_org_id=?2 AND actor_id=?3) +
            (SELECT COUNT(*) FROM compute_submission_closures WHERE pool_id=?1 AND team_org_id=?2 AND actor_id=?3)",
            params![pool, team, actor], |r| r.get(0))?.unwrap_or(0))
    }

    pub fn insert_submission_receipt(&mut self, actor: &str, id: &str, receipt: &SubmissionReceipt, expires_at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO compute_submission_receipts(pool_id,team_org_id,actor_id,submission_id,request_hash,job_id,admitted_at,expires_at)
            VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![receipt.pool_id, receipt.team_org_id, actor, id, receipt.request_hash, receipt.job_id, receipt.admitted_at, expires_at])?;
        Ok(())
    }

    pub fn job_insert(&mut self, j: &JobRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO compute_jobs({JOB_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)"),
            params![
                j.id, j.pool_id, j.team_org_id, j.submitted_by, j.kind, j.input, j.input_hash, j.state, j.seq, j.runner_id, j.lease_hash,
                j.lease_expires_at, j.attempts, j.max_attempts, j.result, j.error, j.cleaned_at, j.created_at, j.started_at, j.finished_at
            ],
        )?;
        Ok(())
    }
    pub fn job_get(&mut self, id: &str) -> MiniResult<Option<JobRow>> {
        self.one(&format!("SELECT {JOB_COLS} FROM compute_jobs WHERE id = ?1"), [id], job_row)
    }
    pub fn job_update(&mut self, j: &JobRow) -> MiniResult<()> {
        self.exec(
            "UPDATE compute_jobs SET state = ?2, runner_id = ?3, lease_hash = ?4, lease_expires_at = ?5, attempts = ?6, result = ?7, error = ?8,
               cleaned_at = ?9, started_at = ?10, finished_at = ?11 WHERE id = ?1",
            params![j.id, j.state, j.runner_id, j.lease_hash, j.lease_expires_at, j.attempts, j.result, j.error, j.cleaned_at, j.started_at, j.finished_at],
        )?;
        Ok(())
    }
    pub fn jobs_for_team(&mut self, team_org_id: &str, pool_id: Option<&str>, limit: i64) -> MiniResult<Vec<JobRow>> {
        self.many(
            &format!("SELECT {JOB_COLS} FROM compute_jobs WHERE team_org_id = ?1 AND (?2 IS NULL OR pool_id = ?2) AND NOT EXISTS (SELECT 1 FROM p107_fixture_dispatches WHERE job_id = compute_jobs.id) ORDER BY seq DESC, created_at DESC LIMIT ?3"),
            params![team_org_id, pool_id, limit],
            job_row,
        )
    }
    pub fn jobs_in_state(&mut self, pool_id: &str, state: &str) -> MiniResult<Vec<JobRow>> {
        self.many(&format!("SELECT {JOB_COLS} FROM compute_jobs WHERE pool_id = ?1 AND state = ?2 ORDER BY seq"), params![pool_id, state], job_row)
    }
    pub fn queued_count(&mut self, pool_id: &str) -> MiniResult<i64> {
        Ok(self.one("SELECT COUNT(*) FROM compute_jobs WHERE pool_id = ?1 AND state = 'queued'", [pool_id], |r| r.get(0))?.unwrap_or(0))
    }
    pub fn queued_before(&mut self, pool_id: &str, team_org_id: &str, seq: i64) -> MiniResult<i64> {
        Ok(self.one(
            "SELECT COUNT(*) FROM compute_jobs WHERE pool_id = ?1 AND state = 'queued' AND team_org_id = ?2 AND seq < ?3",
            params![pool_id, team_org_id, seq], |r| r.get(0),
        )?.unwrap_or(0))
    }
    pub fn job_count(&mut self, pool_id: &str, team_org_id: &str, state: &str) -> MiniResult<i64> {
        Ok(self
            .one("SELECT COUNT(*) FROM compute_jobs WHERE pool_id = ?1 AND team_org_id = ?2 AND state = ?3", params![pool_id, team_org_id, state], |r| r.get(0))?
            .unwrap_or(0))
    }
    pub fn jobs_with_expired_lease(&mut self, now: i64) -> MiniResult<Vec<JobRow>> {
        self.many(&format!("SELECT {JOB_COLS} FROM compute_jobs WHERE state = 'leased' AND lease_expires_at < ?1 ORDER BY seq"), [now], job_row)
    }
    pub fn leased_runner_ids(&mut self, pool_id: &str) -> MiniResult<Vec<String>> {
        self.many(
            "SELECT DISTINCT runner_id FROM compute_jobs WHERE pool_id=?1 AND state='leased' AND runner_id IS NOT NULL",
            params![pool_id], |r| r.get(0),
        )
    }

    pub fn job_leased_by(&mut self, runner_id: &str) -> MiniResult<Option<JobRow>> {
        self.one(&format!("SELECT {JOB_COLS} FROM compute_jobs WHERE state = 'leased' AND runner_id = ?1 LIMIT 1"), [runner_id], job_row)
    }
}
