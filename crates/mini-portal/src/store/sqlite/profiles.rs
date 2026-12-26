//! SQLite side of [`ProfileRow`] (table `member_profiles`; migration `member_profiles`).

use super::SqliteTx;
use crate::store::profiles::ProfileRow;
use mini_contract::MiniResult;
use rusqlite::params;

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS member_profiles(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  about TEXT NOT NULL,
  help TEXT NOT NULL,
  languages TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(org_id, user_id));
"#;

const COLS: &str = "org_id, user_id, about, help, languages, updated_at";

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ProfileRow> {
    let list = |s: String| serde_json::from_str::<Vec<String>>(&s).unwrap_or_default();
    Ok(ProfileRow {
        org_id: r.get(0)?,
        user_id: r.get(1)?,
        about: r.get(2)?,
        help: list(r.get(3)?),
        languages: list(r.get(4)?),
        updated_at: r.get(5)?,
    })
}

impl SqliteTx<'_> {
    pub fn profile(&mut self, org: &str, user: &str) -> MiniResult<Option<ProfileRow>> {
        self.one(&format!("SELECT {COLS} FROM member_profiles WHERE org_id = ?1 AND user_id = ?2"), [org, user], row)
    }
    pub fn profiles_of_org(&mut self, org: &str) -> MiniResult<Vec<ProfileRow>> {
        self.many(&format!("SELECT {COLS} FROM member_profiles WHERE org_id = ?1 ORDER BY user_id"), [org], row)
    }
    pub fn profile_put(&mut self, p: &ProfileRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO member_profiles(org_id, user_id, about, help, languages, updated_at) VALUES (?1,?2,?3,?4,?5,?6) \
             ON CONFLICT(org_id, user_id) DO UPDATE SET about = excluded.about, help = excluded.help, \
             languages = excluded.languages, updated_at = excluded.updated_at",
            params![p.org_id, p.user_id, p.about, serde_json::json!(p.help).to_string(), serde_json::json!(p.languages).to_string(), p.updated_at],
        )?;
        Ok(())
    }
}
