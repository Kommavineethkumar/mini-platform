//! How many people opened a shared app in a week (`service::app_use`): this week as marks that say nobody's name, the weeks before as
//! a number. Migration `app_use`.

use super::SqliteTx;
use mini_contract::MiniResult;
use rusqlite::params;

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS app_use_secrets(week INTEGER PRIMARY KEY, secret TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS app_use_marks(
  week INTEGER NOT NULL,
  package_id TEXT NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  mark TEXT NOT NULL, day INTEGER NOT NULL,
  PRIMARY KEY(week, package_id, mark)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS app_use_weeks(
  package_id TEXT NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  week INTEGER NOT NULL, people INTEGER NOT NULL,
  PRIMARY KEY(package_id, week)) WITHOUT ROWID;
"#;

impl SqliteTx<'_> {
    /// The secret of a week: `fresh` when it has none yet.
    pub fn app_use_secret(&mut self, week: i64, fresh: &str) -> MiniResult<String> {
        self.exec("INSERT INTO app_use_secrets(week, secret) VALUES(?1, ?2) ON CONFLICT(week) DO NOTHING", params![week, fresh])?;
        Ok(self.one("SELECT secret FROM app_use_secrets WHERE week = ?1", params![week], |r| r.get(0))?.unwrap_or_default())
    }
    /// The same mark again changes nothing: its day is the first one.
    pub fn app_use_mark(&mut self, package: &str, week: i64, mark: &str, day: i64) -> MiniResult<()> {
        self.exec("INSERT INTO app_use_marks(week, package_id, mark, day) VALUES(?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING", params![week, package, mark, day])?;
        Ok(())
    }
    /// How many marks a week has from the days before `day`.
    pub fn app_use_marked(&mut self, package: &str, week: i64, day: i64) -> MiniResult<i64> {
        Ok(self.one("SELECT COUNT(*) FROM app_use_marks WHERE week = ?1 AND package_id = ?2 AND day < ?3", params![week, package, day], |r| r.get(0))?.unwrap_or(0))
    }
    pub fn app_use_count(&mut self, package: &str, week: i64) -> MiniResult<Option<i64>> {
        self.one("SELECT people FROM app_use_weeks WHERE package_id = ?1 AND week = ?2", params![package, week], |r| r.get(0))
    }
    pub fn app_use_open_before(&mut self, week: i64) -> MiniResult<bool> {
        Ok(self.one("SELECT 1 FROM app_use_secrets WHERE week < ?1 LIMIT 1", params![week], |_| Ok(()))?.is_some())
    }
    /// Numbers for the weeks before `week`, without their marks and secrets; numbers from before `oldest` go. How many weeks were closed.
    pub fn app_use_close(&mut self, week: i64, oldest: i64) -> MiniResult<u64> {
        self.exec(
            "INSERT INTO app_use_weeks(package_id, week, people) SELECT package_id, week, COUNT(*) FROM app_use_marks WHERE week < ?1 GROUP BY package_id, week
             ON CONFLICT(package_id, week) DO UPDATE SET people = excluded.people",
            params![week],
        )?;
        self.exec("DELETE FROM app_use_marks WHERE week < ?1", params![week])?;
        self.exec("DELETE FROM app_use_weeks WHERE week < ?1", params![oldest])?;
        self.exec("DELETE FROM app_use_secrets WHERE week < ?1", params![week])
    }
}
