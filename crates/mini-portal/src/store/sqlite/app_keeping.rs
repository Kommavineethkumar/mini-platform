//! SQLite side of `service::app_keeping`: who is asked to look after a shared app, which apps an organisation has retired, and the
//! inbox rows about both (migration `app_keeping`). Who the owner is stays where it was: `packages.publisher_user_id`.

use super::SqliteTx;
use mini_contract::{new_id, now_ms, MiniResult};
use rusqlite::params;
use serde_json::{json, Value};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS app_offers(
  package_id TEXT PRIMARY KEY REFERENCES packages(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  to_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  by_id TEXT NOT NULL REFERENCES users(id),
  note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS app_retired(
  package_id TEXT NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  by_id TEXT NOT NULL REFERENCES users(id),
  at INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', instead_id TEXT NULL REFERENCES packages(id) ON DELETE SET NULL,
  PRIMARY KEY(org_id, package_id));
CREATE TABLE IF NOT EXISTS app_notices(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  package_id TEXT NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, sender_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL, read_at INTEGER NULL,
  UNIQUE(org_id, package_id, kind, recipient_id));
CREATE INDEX IF NOT EXISTS app_notices_inbox ON app_notices(org_id, recipient_id, created_at DESC);
"#;

/// Somebody is asked to look after an app; it changes nothing before they say yes.
#[derive(Debug, Clone)]
pub struct AppOffer {
    pub package_id: String,
    pub org_id: String,
    pub to: String,
    pub by: String,
    pub note: String,
    pub at: i64,
}

/// An app one organisation has retired.
#[derive(Debug, Clone)]
pub struct AppRetired {
    pub by: String,
    pub at: i64,
    pub reason: String,
    pub instead: Option<String>,
}

impl SqliteTx<'_> {
    pub fn app_offer(&mut self, package: &str) -> MiniResult<Option<AppOffer>> {
        self.one("SELECT package_id, org_id, to_id, by_id, note, at FROM app_offers WHERE package_id = ?1", [package], |r| {
            Ok(AppOffer { package_id: r.get(0)?, org_id: r.get(1)?, to: r.get(2)?, by: r.get(3)?, note: r.get(4)?, at: r.get(5)? })
        })
    }
    pub fn app_offer_put(&mut self, o: &AppOffer) -> MiniResult<()> {
        self.exec("INSERT OR REPLACE INTO app_offers(package_id, org_id, to_id, by_id, note, at) VALUES(?1,?2,?3,?4,?5,?6)", params![o.package_id, o.org_id, o.to, o.by, o.note, o.at])?;
        Ok(())
    }
    pub fn app_offer_end(&mut self, package: &str) -> MiniResult<()> {
        self.exec("DELETE FROM app_offers WHERE package_id = ?1", [package])?;
        Ok(())
    }
    /// What an organisation asked `user` to look after, when they leave it.
    pub fn app_offers_end_for(&mut self, org: &str, user: &str) -> MiniResult<()> {
        self.exec("DELETE FROM app_offers WHERE org_id = ?1 AND to_id = ?2", [org, user])?;
        Ok(())
    }

    pub fn app_retired(&mut self, org: &str, package: &str) -> MiniResult<Option<AppRetired>> {
        self.one("SELECT by_id, at, reason, instead_id FROM app_retired WHERE org_id = ?1 AND package_id = ?2", [org, package], |r| {
            Ok(AppRetired { by: r.get(0)?, at: r.get(1)?, reason: r.get(2)?, instead: r.get(3)? })
        })
    }
    pub fn app_retired_in(&mut self, org: &str) -> MiniResult<Vec<String>> {
        self.many("SELECT package_id FROM app_retired WHERE org_id = ?1", [org], |r| r.get(0))
    }
    pub fn app_retire(&mut self, org: &str, package: &str, r: &AppRetired) -> MiniResult<()> {
        self.exec(
            "INSERT OR REPLACE INTO app_retired(org_id, package_id, by_id, at, reason, instead_id) VALUES(?1,?2,?3,?4,?5,?6)",
            params![org, package, r.by, r.at, r.reason, r.instead],
        )?;
        Ok(())
    }
    pub fn app_bring_back(&mut self, org: &str, package: &str) -> MiniResult<()> {
        self.exec("DELETE FROM app_retired WHERE org_id = ?1 AND package_id = ?2", [org, package])?;
        Ok(())
    }

    /// Tells somebody about an app; the same news again is new again, in place of the row before it.
    pub fn app_notice_put(&mut self, org: &str, package: &str, kind: &str, recipient: &str, sender: &str) -> MiniResult<()> {
        self.exec(
            "INSERT OR REPLACE INTO app_notices(id, org_id, package_id, kind, recipient_id, sender_id, created_at) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![new_id("ntf"), org, package, kind, recipient, sender, now_ms()],
        )?;
        Ok(())
    }
    pub fn app_notices_end(&mut self, org: &str, package: &str, kind: &str) -> MiniResult<()> {
        self.exec("DELETE FROM app_notices WHERE org_id = ?1 AND package_id = ?2 AND kind = ?3", [org, package, kind])?;
        Ok(())
    }
    /// `(package id, sender id, row)`, newest first. Whether one still holds is the caller's to check.
    pub fn app_notices(&mut self, org: &str, recipient: &str) -> MiniResult<Vec<(String, String, Value)>> {
        self.many(
            "SELECT n.id, n.kind, n.package_id, n.created_at, n.read_at, n.sender_id, u.name FROM app_notices n JOIN users u ON u.id = n.sender_id \
             WHERE n.org_id = ?1 AND n.recipient_id = ?2 ORDER BY n.created_at DESC LIMIT 100",
            [org, recipient],
            |r| {
                let package: String = r.get(2)?;
                let row = json!({"id": r.get::<_, String>(0)?, "kind": r.get::<_, String>(1)?, "packageId": package,
                    "createdAt": r.get::<_, i64>(3)?, "readAt": r.get::<_, Option<i64>>(4)?, "sender": r.get::<_, String>(6)?});
                Ok((package, r.get(5)?, row))
            },
        )
    }

    /// The listing is somebody else's from now on: who asked for it, and who it is for.
    pub fn listing_hand(&mut self, id: &str, to: &str, people: Option<&[String]>) -> MiniResult<()> {
        self.exec("UPDATE listings SET requested_by = ?2, people_json = ?3 WHERE id = ?1", params![id, to, people.map(|p| json!(p).to_string())])?;
        Ok(())
    }
}
