//! What a person keeps for themselves about messages: words that go out later (`service::message_later`) and messages they
//! saved, with a reminder or without (`service::message_saved`). Migrations `messages_later` and `messages_saved`.
//!
//! Every read here is by the person whose row it is. Only [`crate::message_due`] looks across people, for what has come due.

use super::SqliteTx;
use mini_contract::MiniResult;
use rusqlite::{params, Row};

// No reference to the conversation: with its workspace gone the words stay, and their writer is told at their time.
pub(super) const LATER: &str = r#"
CREATE TABLE IF NOT EXISTS messages_later(
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL, subject TEXT NULL, reply_to TEXT NULL, client_id TEXT NULL,
  send_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
  failed TEXT NULL, failed_at INTEGER NULL, read_at INTEGER NULL,
  UNIQUE(user_id, client_id));
CREATE INDEX IF NOT EXISTS messages_later_due ON messages_later(send_at) WHERE failed IS NULL;
CREATE INDEX IF NOT EXISTS messages_later_of ON messages_later(user_id, org_id, send_at);
"#;

pub(super) const SAVED: &str = r#"
CREATE TABLE IF NOT EXISTS messages_saved(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  saved_at INTEGER NOT NULL, remind_at INTEGER NULL, reminded_at INTEGER NULL, read_at INTEGER NULL,
  PRIMARY KEY(user_id, message_id)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS messages_saved_due ON messages_saved(remind_at) WHERE remind_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS messages_saved_message ON messages_saved(message_id);
"#;

/// A message that waits for its time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaterRow {
    pub id: String,
    pub org_id: String,
    pub conversation_id: String,
    pub user_id: String,
    pub body: String,
    pub subject: Option<String>,
    pub reply_to: Option<String>,
    pub client_id: Option<String>,
    pub send_at: i64,
    pub created_at: i64,
    /// Why it did not go, in words for its writer. It then waits for them, not for a time.
    pub failed: Option<String>,
    pub failed_at: Option<i64>,
    /// When they put the note about that away.
    pub read_at: Option<i64>,
}

const LATER_COLS: &str = "id, org_id, conversation_id, user_id, body, subject, reply_to, client_id, send_at, created_at, failed, failed_at, read_at";

fn later(r: &Row) -> rusqlite::Result<LaterRow> {
    Ok(LaterRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        conversation_id: r.get(2)?,
        user_id: r.get(3)?,
        body: r.get(4)?,
        subject: r.get(5)?,
        reply_to: r.get(6)?,
        client_id: r.get(7)?,
        send_at: r.get(8)?,
        created_at: r.get(9)?,
        failed: r.get(10)?,
        failed_at: r.get(11)?,
        read_at: r.get(12)?,
    })
}

/// A message somebody saved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SavedRow {
    pub user_id: String,
    pub message_id: String,
    pub org_id: String,
    pub saved_at: i64,
    /// When to bring it back; none once that has happened.
    pub remind_at: Option<i64>,
    pub reminded_at: Option<i64>,
    pub read_at: Option<i64>,
}

const SAVED_COLS: &str = "user_id, message_id, org_id, saved_at, remind_at, reminded_at, read_at";

fn saved(r: &Row) -> rusqlite::Result<SavedRow> {
    Ok(SavedRow { user_id: r.get(0)?, message_id: r.get(1)?, org_id: r.get(2)?, saved_at: r.get(3)?, remind_at: r.get(4)?, reminded_at: r.get(5)?, read_at: r.get(6)? })
}

impl SqliteTx<'_> {
    pub fn later_put(&mut self, x: &LaterRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT OR REPLACE INTO messages_later({LATER_COLS}) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"),
            params![x.id, x.org_id, x.conversation_id, x.user_id, x.body, x.subject, x.reply_to, x.client_id, x.send_at, x.created_at, x.failed, x.failed_at, x.read_at],
        )?;
        Ok(())
    }
    pub fn later_of(&mut self, org: &str, user: &str) -> MiniResult<Vec<LaterRow>> {
        self.many(&format!("SELECT {LATER_COLS} FROM messages_later WHERE user_id = ?1 AND org_id = ?2 ORDER BY send_at, created_at, id"), params![user, org], later)
    }
    pub fn later_by_id(&mut self, id: &str) -> MiniResult<Option<LaterRow>> {
        self.one(&format!("SELECT {LATER_COLS} FROM messages_later WHERE id = ?1"), params![id], later)
    }
    pub fn later_by_client_id(&mut self, user: &str, client_id: &str) -> MiniResult<Option<LaterRow>> {
        self.one(&format!("SELECT {LATER_COLS} FROM messages_later WHERE user_id = ?1 AND client_id = ?2"), params![user, client_id], later)
    }
    /// Whether there was one to take away.
    pub fn later_delete(&mut self, id: &str) -> MiniResult<bool> {
        Ok(self.exec("DELETE FROM messages_later WHERE id = ?1", params![id])? > 0)
    }
    /// The ids of what should go out by `now`, the longest due first.
    pub fn later_due(&mut self, now: i64, limit: usize) -> MiniResult<Vec<String>> {
        self.many("SELECT id FROM messages_later WHERE failed IS NULL AND send_at <= ?1 ORDER BY send_at, created_at, id LIMIT ?2", params![now, limit as i64], |r| r.get(0))
    }

    pub fn saved_put(&mut self, x: &SavedRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT OR REPLACE INTO messages_saved({SAVED_COLS}) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)"),
            params![x.user_id, x.message_id, x.org_id, x.saved_at, x.remind_at, x.reminded_at, x.read_at],
        )?;
        Ok(())
    }
    pub fn saved_of(&mut self, org: &str, user: &str) -> MiniResult<Vec<SavedRow>> {
        self.many(&format!("SELECT {SAVED_COLS} FROM messages_saved WHERE user_id = ?1 AND org_id = ?2 ORDER BY saved_at DESC, message_id"), params![user, org], saved)
    }
    pub fn saved_one(&mut self, user: &str, message: &str) -> MiniResult<Option<SavedRow>> {
        self.one(&format!("SELECT {SAVED_COLS} FROM messages_saved WHERE user_id = ?1 AND message_id = ?2"), params![user, message], saved)
    }
    pub fn saved_delete(&mut self, user: &str, message: &str) -> MiniResult<bool> {
        Ok(self.exec("DELETE FROM messages_saved WHERE user_id = ?1 AND message_id = ?2", params![user, message])? > 0)
    }
    /// Reminders whose time has come by `now`.
    pub fn saved_due(&mut self, now: i64, limit: usize) -> MiniResult<Vec<SavedRow>> {
        self.many(&format!("SELECT {SAVED_COLS} FROM messages_saved WHERE remind_at IS NOT NULL AND remind_at <= ?1 ORDER BY remind_at LIMIT ?2"), params![now, limit as i64], saved)
    }
}
