//! SQLite side of [`TwoStepTx`] (tables `two_step` and `two_step_recovery_codes`; migration `two_step_sign_in`).

use super::SqliteTx;
use crate::store::two_step::{TwoStepRow, TwoStepTx};
use mini_contract::MiniResult;
use rusqlite::params;

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS two_step(
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  last_step INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  enabled_at INTEGER);
CREATE TABLE IF NOT EXISTS two_step_recovery_codes(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  PRIMARY KEY(user_id, code_hash));
"#;

impl TwoStepTx for SqliteTx<'_> {
    fn two_step_get(&mut self, user_id: &str) -> MiniResult<Option<TwoStepRow>> {
        self.one("SELECT secret, enabled, last_step FROM two_step WHERE user_id = ?1", [user_id], |r| {
            Ok(TwoStepRow { secret: r.get(0)?, enabled: r.get::<_, i64>(1)? != 0, last_step: r.get(2)? })
        })
    }
    fn two_step_put_pending(&mut self, user_id: &str, secret: &str, now: i64) -> MiniResult<()> {
        self.exec("DELETE FROM two_step_recovery_codes WHERE user_id = ?1", [user_id])?;
        self.exec(
            "INSERT INTO two_step(user_id, secret, enabled, last_step, created_at, enabled_at) VALUES (?1, ?2, 0, 0, ?3, NULL) \
             ON CONFLICT(user_id) DO UPDATE SET secret = excluded.secret, enabled = 0, last_step = 0, created_at = excluded.created_at, enabled_at = NULL",
            params![user_id, secret, now],
        )?;
        Ok(())
    }
    fn two_step_enable(&mut self, user_id: &str, last_step: i64, now: i64) -> MiniResult<()> {
        self.exec("UPDATE two_step SET enabled = 1, last_step = ?2, enabled_at = ?3 WHERE user_id = ?1", params![user_id, last_step, now])?;
        Ok(())
    }
    fn two_step_set_last_step(&mut self, user_id: &str, last_step: i64) -> MiniResult<()> {
        self.exec("UPDATE two_step SET last_step = ?2 WHERE user_id = ?1 AND last_step < ?2", params![user_id, last_step])?;
        Ok(())
    }
    fn two_step_delete(&mut self, user_id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM two_step_recovery_codes WHERE user_id = ?1", [user_id])?;
        self.exec("DELETE FROM two_step WHERE user_id = ?1", [user_id])?;
        Ok(())
    }
    fn two_step_recovery_replace(&mut self, user_id: &str, hashes: &[String]) -> MiniResult<()> {
        self.exec("DELETE FROM two_step_recovery_codes WHERE user_id = ?1", [user_id])?;
        for hash in hashes {
            self.exec("INSERT OR IGNORE INTO two_step_recovery_codes(user_id, code_hash) VALUES (?1, ?2)", params![user_id, hash])?;
        }
        Ok(())
    }
    fn two_step_recovery_take(&mut self, user_id: &str, hash: &str) -> MiniResult<bool> {
        // The account's hashes (ten at most) are read by account alone and each is compared in full, so how long this
        // takes says nothing about how much of a guess's hash matched a stored one.
        let stored: Vec<String> = self.many("SELECT code_hash FROM two_step_recovery_codes WHERE user_id = ?1", [user_id], |r| r.get(0))?;
        let mut found = None;
        for h in &stored {
            if crate::setup_code::ct_eq(h.as_bytes(), hash.as_bytes()) {
                found = Some(h);
            }
        }
        let Some(found) = found else { return Ok(false) };
        Ok(self.exec("DELETE FROM two_step_recovery_codes WHERE user_id = ?1 AND code_hash = ?2", params![user_id, found])? > 0)
    }
    fn two_step_recovery_count(&mut self, user_id: &str) -> MiniResult<i64> {
        Ok(self.one("SELECT COUNT(*) FROM two_step_recovery_codes WHERE user_id = ?1", [user_id], |r| r.get(0))?.unwrap_or(0))
    }
}
