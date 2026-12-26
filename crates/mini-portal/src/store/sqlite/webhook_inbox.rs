//! SQLite side of [`WebhookInboxTx`] (tables `webhook_inboxes`, `webhook_inbox_deliveries`; migration
//! `webhook_inboxes`; `webhook_inboxes.read_seq` is added by the hook of migration `webhook_inbox_read_seq`).
//!
//! `size` sits before `headers` and `body` in a delivery row so that counting an inbox's bytes never follows a body's
//! overflow pages. A delivery's number comes from its inbox row (`last_seq`), not from the rows that are left, so a
//! number that was acknowledged or aged out is never given out again.

use super::SqliteTx;
use crate::store::webhook_inbox::{WebhookDelivery, WebhookInbox};
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS webhook_inboxes(
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE,
  verify_hash TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 0,
  acked_seq INTEGER NOT NULL DEFAULT 0,
  last_received_at INTEGER);
CREATE INDEX IF NOT EXISTS webhook_inboxes_user ON webhook_inboxes(user_id, created_at);
CREATE TABLE IF NOT EXISTS webhook_inbox_deliveries(
  inbox_id TEXT NOT NULL REFERENCES webhook_inboxes(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  size INTEGER NOT NULL,
  headers TEXT NOT NULL,
  body BLOB NOT NULL,
  PRIMARY KEY(inbox_id, seq));
CREATE INDEX IF NOT EXISTS webhook_inbox_deliveries_received ON webhook_inbox_deliveries(received_at);
"#;

const INBOX: &str = "SELECT id, user_id, key_hash, verify_hash, label, created_at, last_seq, acked_seq, last_received_at, read_seq FROM webhook_inboxes";

fn inbox(r: &Row) -> rusqlite::Result<WebhookInbox> {
    Ok(WebhookInbox {
        id: r.get(0)?,
        user_id: r.get(1)?,
        key_hash: r.get(2)?,
        verify_hash: r.get(3)?,
        label: r.get(4)?,
        created_at: r.get(5)?,
        last_seq: r.get(6)?,
        acked_seq: r.get(7)?,
        last_received_at: r.get(8)?,
        read_seq: r.get(9)?,
    })
}

impl SqliteTx<'_> {
    pub fn webhook_inbox_insert(&mut self, i: &WebhookInbox) -> MiniResult<()> {
        self.exec(
            "INSERT INTO webhook_inboxes(id, user_id, key_hash, verify_hash, label, created_at, last_seq, acked_seq, last_received_at, read_seq) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![i.id, i.user_id, i.key_hash, i.verify_hash, i.label, i.created_at, i.last_seq, i.acked_seq, i.last_received_at, i.read_seq],
        )?;
        Ok(())
    }
    pub fn webhook_inbox(&mut self, id: &str) -> MiniResult<Option<WebhookInbox>> {
        self.one(&format!("{INBOX} WHERE id = ?1"), [id], inbox)
    }
    pub fn webhook_inbox_by_key(&mut self, key_hash: &str) -> MiniResult<Option<WebhookInbox>> {
        self.one(&format!("{INBOX} WHERE key_hash = ?1"), [key_hash], inbox)
    }
    pub fn webhook_inboxes_of(&mut self, user_id: &str) -> MiniResult<Vec<WebhookInbox>> {
        self.many(&format!("{INBOX} WHERE user_id = ?1 ORDER BY created_at, id"), [user_id], inbox)
    }
    pub fn webhook_inbox_delete(&mut self, id: &str) -> MiniResult<bool> {
        // The foreign key would do it; saying so does not depend on the connection's `foreign_keys` pragma.
        self.exec("DELETE FROM webhook_inbox_deliveries WHERE inbox_id = ?1", [id])?;
        Ok(self.exec("DELETE FROM webhook_inboxes WHERE id = ?1", [id])? > 0)
    }
    pub fn webhook_inbox_usage(&mut self, inbox_id: &str, after: i64) -> MiniResult<(u64, u64)> {
        let (n, bytes) = self
            .one(
                "SELECT COUNT(*), COALESCE(SUM(size), 0) FROM webhook_inbox_deliveries WHERE inbox_id = ?1 AND received_at > ?2",
                params![inbox_id, after],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
            )?
            .unwrap_or((0, 0));
        Ok((n.max(0) as u64, bytes.max(0) as u64))
    }
    pub fn webhook_delivery_push(&mut self, inbox_id: &str, received_at: i64, headers: &str, body: &[u8]) -> MiniResult<Option<i64>> {
        if self.exec("UPDATE webhook_inboxes SET last_seq = last_seq + 1, last_received_at = ?2 WHERE id = ?1", params![inbox_id, received_at])? == 0 {
            return Ok(None);
        }
        let Some(seq) = self.one("SELECT last_seq FROM webhook_inboxes WHERE id = ?1", [inbox_id], |r| r.get::<_, i64>(0))? else {
            return Ok(None);
        };
        self.exec(
            "INSERT INTO webhook_inbox_deliveries(inbox_id, seq, received_at, size, headers, body) VALUES (?1,?2,?3,?4,?5,?6)",
            params![inbox_id, seq, received_at, (headers.len() + body.len()) as i64, headers, body],
        )?;
        Ok(Some(seq))
    }
    pub fn webhook_inbox_deliveries(&mut self, inbox_id: &str, after: i64, limit: usize) -> MiniResult<Vec<WebhookDelivery>> {
        self.many(
            "SELECT seq, received_at, headers, body FROM webhook_inbox_deliveries WHERE inbox_id = ?1 AND received_at > ?2 ORDER BY seq LIMIT ?3",
            params![inbox_id, after, limit as i64],
            |r| Ok(WebhookDelivery { seq: r.get(0)?, received_at: r.get(1)?, headers: r.get(2)?, body: r.get(3)? }),
        )
    }
    pub fn webhook_inbox_mark_read(&mut self, inbox_id: &str, seq: i64) -> MiniResult<()> {
        self.exec("UPDATE webhook_inboxes SET read_seq = MAX(read_seq, ?2) WHERE id = ?1", params![inbox_id, seq])?;
        Ok(())
    }
    pub fn webhook_deliveries_ack(&mut self, inbox_id: &str, up_to: i64) -> MiniResult<u64> {
        self.exec("UPDATE webhook_inboxes SET acked_seq = MAX(acked_seq, ?2) WHERE id = ?1", params![inbox_id, up_to])?;
        self.exec("DELETE FROM webhook_inbox_deliveries WHERE inbox_id = ?1 AND seq <= ?2", params![inbox_id, up_to])
    }
    pub fn webhook_delivery_expired(&mut self, cutoff: i64) -> MiniResult<bool> {
        Ok(self.one("SELECT 1 FROM webhook_inbox_deliveries WHERE received_at <= ?1 LIMIT 1", [cutoff], |r| r.get::<_, i64>(0))?.is_some())
    }
    pub fn webhook_deliveries_expire(&mut self, inbox_id: Option<&str>, cutoff: i64, limit: usize) -> MiniResult<u64> {
        match inbox_id {
            Some(id) => self.exec(
                "DELETE FROM webhook_inbox_deliveries WHERE inbox_id = ?1 AND seq IN \
                 (SELECT seq FROM webhook_inbox_deliveries WHERE inbox_id = ?1 AND received_at <= ?2 ORDER BY seq LIMIT ?3)",
                params![id, cutoff, limit as i64],
            ),
            None => self.exec(
                "DELETE FROM webhook_inbox_deliveries WHERE rowid IN \
                 (SELECT rowid FROM webhook_inbox_deliveries WHERE received_at <= ?1 ORDER BY received_at LIMIT ?2)",
                params![cutoff, limit as i64],
            ),
        }
    }
}
