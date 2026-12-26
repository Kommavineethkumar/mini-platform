//! SQLite side of [`crate::store::announcement`] (tables `announcements` and `announcement_reads`; migration `announcements`).

use super::SqliteTx;
use crate::store::announcement::{Announcement, AnnouncementRead, AnnouncementReader, AnnouncementState};
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS announcements(
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL,
  guests INTEGER NOT NULL DEFAULT 0,
  ask_confirm INTEGER NOT NULL DEFAULT 0, confirm_round INTEGER NOT NULL DEFAULT 1, confirm_by TEXT NULL,
  pinned_until INTEGER NULL,
  publish_at INTEGER NULL, published_at INTEGER NULL,
  created_at INTEGER NOT NULL, edited_at INTEGER NULL, edited_by TEXT NULL, reminded_at INTEGER NULL,
  taken_down_at INTEGER NULL, taken_down_by TEXT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  client_key TEXT NULL);
CREATE INDEX IF NOT EXISTS announcements_published ON announcements(org_id, published_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS announcements_planned ON announcements(publish_at) WHERE published_at IS NULL AND publish_at IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS announcements_client_key ON announcements(org_id, author_id, client_key) WHERE client_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS announcement_reads(
  announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seen_at INTEGER NULL, confirmed_at INTEGER NULL, confirmed_round INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(announcement_id, user_id)) WITHOUT ROWID;
"#;

const COLS: &str = "id, org_id, workspace_id, author_id, title, body, guests, ask_confirm, confirm_round, confirm_by, pinned_until, \
     publish_at, published_at, created_at, edited_at, edited_by, reminded_at, taken_down_at, taken_down_by, revision";

/// Everybody an announcement is for, as `m` (their membership) and `u`: active people of the organisation, or of the
/// workspace, without guests unless they were let in. ?1 is the organisation, ?2 the workspace or NULL, ?3 whether guests count.
const AUDIENCE: &str = "FROM org_members m JOIN users u ON u.id = m.user_id \
     WHERE m.org_id = ?1 AND m.status = 'active' AND (?3 OR m.role <> 'guest') \
     AND (?2 IS NULL OR EXISTS (SELECT 1 FROM workspace_members w WHERE w.workspace_id = ?2 AND w.user_id = m.user_id))";

fn row(r: &Row<'_>) -> rusqlite::Result<Announcement> {
    Ok(Announcement {
        id: r.get(0)?,
        org_id: r.get(1)?,
        workspace_id: r.get(2)?,
        author_id: r.get(3)?,
        title: r.get(4)?,
        body: r.get(5)?,
        guests: r.get(6)?,
        ask_confirm: r.get(7)?,
        confirm_round: r.get(8)?,
        confirm_by: r.get(9)?,
        pinned_until: r.get(10)?,
        publish_at: r.get(11)?,
        published_at: r.get(12)?,
        created_at: r.get(13)?,
        edited_at: r.get(14)?,
        edited_by: r.get(15)?,
        reminded_at: r.get(16)?,
        taken_down_at: r.get(17)?,
        taken_down_by: r.get(18)?,
        revision: r.get(19)?,
    })
}

/// `%` and `_` in what somebody typed are letters, not wildcards.
fn like(q: &str) -> String {
    format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))
}

impl SqliteTx<'_> {
    pub fn announcement_insert(&mut self, a: &Announcement, client_key: Option<&str>) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO announcements({COLS}, client_key) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21)"),
            params![a.id, a.org_id, a.workspace_id, a.author_id, a.title, a.body, a.guests, a.ask_confirm, a.confirm_round, a.confirm_by, a.pinned_until,
                a.publish_at, a.published_at, a.created_at, a.edited_at, a.edited_by, a.reminded_at, a.taken_down_at, a.taken_down_by, a.revision, client_key],
        )?;
        Ok(())
    }
    /// Everything that can change, from the revision it was read at. `false`: somebody else changed it first.
    pub fn announcement_update(&mut self, a: &Announcement, from_revision: i64) -> MiniResult<bool> {
        Ok(self.exec(
            "UPDATE announcements SET title=?3, body=?4, guests=?5, ask_confirm=?6, confirm_round=?7, confirm_by=?8, pinned_until=?9, publish_at=?10, \
             published_at=?11, edited_at=?12, edited_by=?13, reminded_at=?14, taken_down_at=?15, taken_down_by=?16, revision=?2+1 WHERE id=?1 AND revision=?2",
            params![a.id, from_revision, a.title, a.body, a.guests, a.ask_confirm, a.confirm_round, a.confirm_by, a.pinned_until, a.publish_at,
                a.published_at, a.edited_at, a.edited_by, a.reminded_at, a.taken_down_at, a.taken_down_by],
        )? > 0)
    }
    /// A reminder changes no word of it, so it does not get in the way of somebody who is editing (`revision` stays).
    pub fn announcement_reminded(&mut self, id: &str, at: i64) -> MiniResult<()> {
        self.exec("UPDATE announcements SET reminded_at = ?2 WHERE id = ?1", params![id, at])?;
        Ok(())
    }
    pub fn announcement_delete(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM announcements WHERE id = ?1", [id])?;
        Ok(())
    }
    pub fn announcement_by_id(&mut self, id: &str) -> MiniResult<Option<Announcement>> {
        self.one(&format!("SELECT {COLS} FROM announcements WHERE id = ?1"), [id], row)
    }
    pub fn announcement_by_client_key(&mut self, org: &str, author: &str, key: &str) -> MiniResult<Option<Announcement>> {
        self.one(&format!("SELECT {COLS} FROM announcements WHERE org_id = ?1 AND author_id = ?2 AND client_key = ?3"), [org, author, key], row)
    }
    /// One page of an organisation's announcements, newest first, from before `(at, id)`. Who may read which is the caller's to check.
    pub fn announcements(&mut self, org: &str, state: AnnouncementState, q: &str, before: Option<(i64, &str)>, limit: usize) -> MiniResult<Vec<Announcement>> {
        let (is, at) = match state {
            AnnouncementState::Live => ("published_at IS NOT NULL AND taken_down_at IS NULL", "published_at"),
            // What goes out next comes last here; the service turns a page of planned ones round.
            AnnouncementState::Planned => ("published_at IS NULL AND taken_down_at IS NULL", "COALESCE(publish_at, 0)"),
            AnnouncementState::Down => ("taken_down_at IS NOT NULL", "taken_down_at"),
        };
        let (at_before, id_before) = before.unwrap_or((i64::MAX, "\u{10ffff}"));
        self.many(
            &format!("SELECT {COLS} FROM announcements WHERE org_id = ?1 AND {is} AND (?2 = '' OR title LIKE ?3 ESCAPE '\\' OR body LIKE ?3 ESCAPE '\\') \
                      AND ({at} < ?4 OR ({at} = ?4 AND id < ?5)) ORDER BY {at} DESC, id DESC LIMIT ?6"),
            params![org, q, like(q), at_before, id_before, limit as i64],
            row,
        )
    }
    /// The ones up now that may still ask something of somebody: pinned, waiting for confirmations, or out since `since`.
    pub fn announcements_current(&mut self, org: &str, now: i64, since: i64) -> MiniResult<Vec<Announcement>> {
        self.many(
            &format!("SELECT {COLS} FROM announcements WHERE org_id = ?1 AND published_at IS NOT NULL AND taken_down_at IS NULL \
                      AND (pinned_until > ?2 OR ask_confirm = 1 OR published_at >= ?3) ORDER BY published_at DESC, id DESC LIMIT 200"),
            params![org, now, since],
            row,
        )
    }
    pub fn announcements_due(&mut self, now: i64) -> MiniResult<Vec<Announcement>> {
        self.many(
            &format!("SELECT {COLS} FROM announcements WHERE published_at IS NULL AND publish_at IS NOT NULL AND publish_at <= ?1 AND taken_down_at IS NULL ORDER BY publish_at, id LIMIT 100"),
            [now],
            row,
        )
    }
    pub fn announcement_read_of(&mut self, id: &str, user: &str) -> MiniResult<AnnouncementRead> {
        Ok(self
            .one("SELECT seen_at, confirmed_at, confirmed_round FROM announcement_reads WHERE announcement_id = ?1 AND user_id = ?2", [id, user], |r| {
                Ok(AnnouncementRead { seen_at: r.get(0)?, confirmed_at: r.get(1)?, confirmed_round: r.get(2)? })
            })?
            .unwrap_or_default())
    }
    /// The first time counts. `false`: they had seen it already.
    pub fn announcement_seen(&mut self, id: &str, user: &str, at: i64) -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT INTO announcement_reads(announcement_id, user_id, seen_at) VALUES(?1,?2,?3) \
             ON CONFLICT(announcement_id, user_id) DO UPDATE SET seen_at = ?3 WHERE seen_at IS NULL",
            params![id, user, at],
        )? > 0)
    }
    /// Confirming is seeing it too. `false`: they had confirmed this round already.
    pub fn announcement_confirm(&mut self, id: &str, user: &str, round: i64, at: i64) -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT INTO announcement_reads(announcement_id, user_id, seen_at, confirmed_at, confirmed_round) VALUES(?1,?2,?3,?3,?4) \
             ON CONFLICT(announcement_id, user_id) DO UPDATE SET seen_at = COALESCE(seen_at, ?3), confirmed_at = ?3, confirmed_round = ?4 WHERE confirmed_round < ?4",
            params![id, user, at, round],
        )? > 0)
    }
    /// How many people something for this audience reaches, its author left out.
    pub fn announcement_audience(&mut self, org: &str, workspace: Option<&str>, guests: bool, author: &str) -> MiniResult<i64> {
        Ok(self
            .one(&format!("SELECT COUNT(*) {AUDIENCE} AND m.user_id <> ?4"), params![org, workspace, guests, author], |r| r.get(0))?
            .unwrap_or(0))
    }
    /// `(people it is for, who saw it, who confirmed the round that counts)`, its author left out.
    pub fn announcement_counts(&mut self, a: &Announcement) -> MiniResult<(i64, i64, i64)> {
        Ok(self
            .one(
                &format!("SELECT COUNT(*), COALESCE(SUM((SELECT COUNT(*) FROM announcement_reads r WHERE r.announcement_id = ?5 AND r.user_id = m.user_id AND r.seen_at IS NOT NULL)), 0), \
                          COALESCE(SUM((SELECT COUNT(*) FROM announcement_reads r WHERE r.announcement_id = ?5 AND r.user_id = m.user_id AND r.confirmed_round >= ?6)), 0) {AUDIENCE} AND m.user_id <> ?4"),
                params![a.org_id, a.workspace_id, a.guests, a.author_id, a.id, a.confirm_round],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?
            .unwrap_or_default())
    }
    /// Everybody it is for but its author, by name, with what each did.
    pub fn announcement_readers(&mut self, a: &Announcement) -> MiniResult<Vec<AnnouncementReader>> {
        self.many(
            &format!("SELECT x.id, x.name, r.seen_at, r.confirmed_at, COALESCE(r.confirmed_round, 0) FROM (SELECT u.id AS id, u.name AS name {AUDIENCE} AND m.user_id <> ?4) x \
                      LEFT JOIN announcement_reads r ON r.announcement_id = ?5 AND r.user_id = x.id ORDER BY x.name COLLATE NOCASE, x.id"),
            params![a.org_id, a.workspace_id, a.guests, a.author_id, a.id],
            |r| {
                Ok(AnnouncementReader {
                    user_id: r.get(0)?,
                    name: r.get(1)?,
                    read: AnnouncementRead { seen_at: r.get(2)?, confirmed_at: r.get(3)?, confirmed_round: r.get(4)? },
                })
            },
        )
    }
}
