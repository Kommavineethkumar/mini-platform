//! Polls in a conversation (`service::message_polls`; migration `message_polls`): what was asked about a message, and who
//! chose what. The message holds the same words, so a reader that knows no polls still reads the question.
//!
//! `message_poll_votes` is the one place that says who chose what. [`PollRow::private`] polls keep it only so that a person
//! can change their vote: `service::message_polls` never gives it to anyone else.

use super::SqliteTx;
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS message_polls(
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  question TEXT NOT NULL, options_json TEXT NOT NULL,
  multiple INTEGER NOT NULL, private INTEGER NOT NULL,
  closes_at INTEGER NULL, closed_at INTEGER NULL);
CREATE TABLE IF NOT EXISTS message_poll_votes(
  message_id TEXT NOT NULL REFERENCES message_polls(message_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  choice INTEGER NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY(message_id, choice, user_id)) WITHOUT ROWID;
"#;

/// A poll, by the message that asks it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PollRow {
    pub message_id: String,
    pub question: String,
    pub options: Vec<String>,
    /// People may choose more than one.
    pub multiple: bool,
    /// Nobody is shown who chose what.
    pub private: bool,
    /// When it closes by itself.
    pub closes_at: Option<i64>,
    /// When somebody closed it before that.
    pub closed_at: Option<i64>,
}

fn poll(r: &Row, from: usize) -> rusqlite::Result<PollRow> {
    let options: String = r.get(from + 2)?;
    Ok(PollRow {
        message_id: r.get(from)?,
        question: r.get(from + 1)?,
        options: serde_json::from_str(&options).unwrap_or_default(),
        multiple: r.get(from + 3)?,
        private: r.get(from + 4)?,
        closes_at: r.get(from + 5)?,
        closed_at: r.get(from + 6)?,
    })
}

const COLS: &str = "p.message_id, p.question, p.options_json, p.multiple, p.private, p.closes_at, p.closed_at";

impl SqliteTx<'_> {
    pub fn message_poll_insert(&mut self, p: &PollRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO message_polls(message_id, question, options_json, multiple, private, closes_at, closed_at) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![p.message_id, p.question, super::js(&p.options), p.multiple, p.private, p.closes_at, p.closed_at],
        )?;
        Ok(())
    }
    pub fn message_poll(&mut self, message: &str) -> MiniResult<Option<PollRow>> {
        self.one(&format!("SELECT {COLS} FROM message_polls p WHERE p.message_id = ?1"), params![message], |r| poll(r, 0))
    }
    /// The polls among the messages after `after` up to `to`, oldest first, with each message's seq and sender.
    pub fn message_polls(&mut self, conversation: &str, after: i64, to: i64) -> MiniResult<Vec<(i64, String, PollRow)>> {
        self.many(
            &format!("SELECT m.seq, m.sender_id, {COLS} FROM messages m JOIN message_polls p ON p.message_id = m.id WHERE m.conversation_id = ?1 AND m.seq > ?2 AND m.seq <= ?3 ORDER BY m.seq"),
            params![conversation, after, to],
            |r| Ok((r.get(0)?, r.get(1)?, poll(r, 2)?)),
        )
    }
    /// `(message, choice, user)` of the votes on the same span, each option's in the order they came.
    pub fn message_poll_votes(&mut self, conversation: &str, after: i64, to: i64) -> MiniResult<Vec<(String, usize, String)>> {
        self.many(
            "SELECT v.message_id, v.choice, v.user_id FROM messages m JOIN message_poll_votes v ON v.message_id = m.id \
             WHERE m.conversation_id = ?1 AND m.seq > ?2 AND m.seq <= ?3 ORDER BY m.seq, v.choice, v.at, v.user_id",
            params![conversation, after, to],
            |r| Ok((r.get(0)?, r.get::<_, i64>(1)?.max(0) as usize, r.get(2)?)),
        )
    }
    /// Makes `choices` all that `user` chose; whether that changed anything. A choice that stays keeps its time.
    pub fn message_poll_vote(&mut self, message: &str, user: &str, choices: &[usize], at: i64) -> MiniResult<bool> {
        let had: Vec<i64> = self.many("SELECT choice FROM message_poll_votes WHERE message_id = ?1 AND user_id = ?2", params![message, user], |r| r.get(0))?;
        let now: Vec<i64> = choices.iter().map(|c| *c as i64).collect();
        let mut changed = 0;
        for gone in had.iter().filter(|c| !now.contains(c)) {
            changed += self.exec("DELETE FROM message_poll_votes WHERE message_id = ?1 AND user_id = ?2 AND choice = ?3", params![message, user, gone])?;
        }
        for new in now.iter().filter(|c| !had.contains(c)) {
            changed += self.exec("INSERT OR IGNORE INTO message_poll_votes(message_id, user_id, choice, at) VALUES(?1, ?2, ?3, ?4)", params![message, user, new, at])?;
        }
        Ok(changed > 0)
    }
    pub fn message_poll_close(&mut self, message: &str, at: i64) -> MiniResult<()> {
        self.exec("UPDATE message_polls SET closed_at = ?2 WHERE message_id = ?1 AND closed_at IS NULL", params![message, at])?;
        Ok(())
    }
    /// Its message was taken back: what was asked and every vote go with it.
    pub fn message_poll_delete(&mut self, message: &str) -> MiniResult<()> {
        self.exec("DELETE FROM message_polls WHERE message_id = ?1", params![message])?;
        Ok(())
    }
}
