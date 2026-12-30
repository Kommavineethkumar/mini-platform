//! Which task or comment a `clientId` made: a request sent again after its answer was lost answers with what is there
//! instead of making a second one. A row goes with its task or comment. Migration `sent_once`.

use super::SqliteTx;
use mini_contract::MiniResult;
use rusqlite::params;

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS task_sends(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, client_id TEXT NOT NULL,
  made_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, digest TEXT NOT NULL,
  PRIMARY KEY(user_id, client_id)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS task_sends_made ON task_sends(made_id);
CREATE TABLE IF NOT EXISTS comment_sends(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, client_id TEXT NOT NULL,
  made_id TEXT NOT NULL REFERENCES task_comments(id) ON DELETE CASCADE, digest TEXT NOT NULL,
  PRIMARY KEY(user_id, client_id)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS comment_sends_made ON comment_sends(made_id);
"#;

#[derive(Debug, Clone, Copy)]
pub enum Sent {
    Task,
    Comment,
}

impl Sent {
    fn table(self) -> &'static str {
        match self {
            Sent::Task => "task_sends",
            Sent::Comment => "comment_sends",
        }
    }
}

impl SqliteTx<'_> {
    /// What `client_id` of this person made, and the digest of what they sent then.
    pub fn sent_before(&mut self, what: Sent, user: &str, client_id: &str) -> MiniResult<Option<(String, String)>> {
        let sql = format!("SELECT made_id, digest FROM {} WHERE user_id = ?1 AND client_id = ?2", what.table());
        self.one(&sql, params![user, client_id], |r| Ok((r.get(0)?, r.get(1)?)))
    }

    pub fn sent_now(&mut self, what: Sent, user: &str, client_id: &str, made: &str, digest: &str) -> MiniResult<()> {
        let sql = format!("INSERT INTO {}(user_id, client_id, made_id, digest) VALUES (?1, ?2, ?3, ?4)", what.table());
        self.exec(&sql, params![user, client_id, made, digest])?;
        Ok(())
    }
}
