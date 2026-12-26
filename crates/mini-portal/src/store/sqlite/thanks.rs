//! Thanks between people (`service::thanks`): who thanked whom, in which words, and who is meant to see it. Migration `thanks`.

use super::SqliteTx;
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS thanks(
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  from_user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  words TEXT NOT NULL, look TEXT NOT NULL,
  seen_by TEXT NOT NULL CHECK(seen_by IN ('org', 'workspace', 'conversation')), place_id TEXT NOT NULL,
  message_id TEXT NULL REFERENCES messages(id) ON DELETE SET NULL,
  client_id TEXT NULL, at INTEGER NOT NULL,
  UNIQUE(from_user, client_id));
CREATE INDEX IF NOT EXISTS thanks_of_org ON thanks(org_id, at DESC, id DESC);
CREATE INDEX IF NOT EXISTS thanks_by ON thanks(from_user, at);
CREATE TABLE IF NOT EXISTS thanks_people(
  thanks_id TEXT NOT NULL REFERENCES thanks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place INTEGER NOT NULL, hidden_at INTEGER NULL, read_at INTEGER NULL,
  PRIMARY KEY(thanks_id, user_id)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS thanks_people_of ON thanks_people(user_id);
"#;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThanksRow {
    pub id: String,
    pub org_id: String,
    pub from_user: String,
    pub words: String,
    /// The picture on it, one of `service::thanks::LOOKS`.
    pub look: String,
    /// `org`, `workspace` or `conversation`, and its id.
    pub seen_by: String,
    pub place_id: String,
    /// The message it is about.
    pub message_id: Option<String>,
    pub client_id: Option<String>,
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThankedRow {
    pub user_id: String,
    pub name: String,
    /// They took it off their own profile.
    pub hidden_at: Option<i64>,
    pub read_at: Option<i64>,
}

const COLS: &str = "t.id, t.org_id, t.from_user, t.words, t.look, t.seen_by, t.place_id, t.message_id, t.client_id, t.at";

fn row(r: &Row) -> rusqlite::Result<ThanksRow> {
    Ok(ThanksRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        from_user: r.get(2)?,
        words: r.get(3)?,
        look: r.get(4)?,
        seen_by: r.get(5)?,
        place_id: r.get(6)?,
        message_id: r.get(7)?,
        client_id: r.get(8)?,
        at: r.get(9)?,
    })
}

impl SqliteTx<'_> {
    pub fn thanks_insert(&mut self, t: &ThanksRow, to: &[String]) -> MiniResult<()> {
        self.exec(
            "INSERT INTO thanks(id, org_id, from_user, words, look, seen_by, place_id, message_id, client_id, at) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![t.id, t.org_id, t.from_user, t.words, t.look, t.seen_by, t.place_id, t.message_id, t.client_id, t.at],
        )?;
        for (i, user) in to.iter().enumerate() {
            self.exec("INSERT INTO thanks_people(thanks_id, user_id, place) VALUES(?1, ?2, ?3)", params![t.id, user, i as i64])?;
        }
        Ok(())
    }
    pub fn thanks_by_id(&mut self, id: &str) -> MiniResult<Option<ThanksRow>> {
        self.one(&format!("SELECT {COLS} FROM thanks t WHERE t.id = ?1"), params![id], row)
    }
    pub fn thanks_by_client_id(&mut self, from: &str, client_id: &str) -> MiniResult<Option<ThanksRow>> {
        self.one(&format!("SELECT {COLS} FROM thanks t WHERE t.from_user = ?1 AND t.client_id = ?2"), params![from, client_id], row)
    }
    /// How many `from` gave since `at`.
    pub fn thanks_since(&mut self, from: &str, at: i64) -> MiniResult<i64> {
        Ok(self.one("SELECT COUNT(*) FROM thanks WHERE from_user = ?1 AND at > ?2", params![from, at], |r| r.get(0))?.unwrap_or(0))
    }
    /// Those of an org older than `before`, the newest first; `to` leaves only the ones that thank that person.
    pub fn thanks_page(&mut self, org: &str, before: Option<(i64, &str)>, to: Option<&str>, limit: usize) -> MiniResult<Vec<ThanksRow>> {
        let (at, id) = before.unwrap_or((i64::MAX, ""));
        self.many(
            &format!(
                "SELECT {COLS} FROM thanks t WHERE t.org_id = ?1 AND (t.at < ?2 OR (t.at = ?2 AND t.id < ?3))
                 AND (?4 IS NULL OR EXISTS(SELECT 1 FROM thanks_people p WHERE p.thanks_id = t.id AND p.user_id = ?4))
                 ORDER BY t.at DESC, t.id DESC LIMIT ?5"
            ),
            params![org, at, id, to, limit as i64],
            row,
        )
    }
    pub fn thanks_people(&mut self, id: &str) -> MiniResult<Vec<ThankedRow>> {
        self.many(
            "SELECT p.user_id, u.name, p.hidden_at, p.read_at FROM thanks_people p JOIN users u ON u.id = p.user_id WHERE p.thanks_id = ?1 ORDER BY p.place",
            params![id],
            |r| Ok(ThankedRow { user_id: r.get(0)?, name: r.get(1)?, hidden_at: r.get(2)?, read_at: r.get(3)? }),
        )
    }
    pub fn thanks_delete(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM thanks WHERE id = ?1", params![id])?;
        Ok(())
    }
    pub fn thanks_hide(&mut self, id: &str, user: &str, at: Option<i64>) -> MiniResult<()> {
        self.exec("UPDATE thanks_people SET hidden_at = ?3 WHERE thanks_id = ?1 AND user_id = ?2", params![id, user, at])?;
        Ok(())
    }
    pub fn thanks_read(&mut self, id: &str, user: &str, at: i64) -> MiniResult<()> {
        self.exec("UPDATE thanks_people SET read_at = ?3 WHERE thanks_id = ?1 AND user_id = ?2 AND read_at IS NULL", params![id, user, at])?;
        Ok(())
    }
}
