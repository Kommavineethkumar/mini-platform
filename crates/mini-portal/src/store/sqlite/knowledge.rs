//! SQLite side of [`KnowledgeTx`] (tables `knowledge_repo`, `knowledge_folders`, `knowledge_entries`,
//! `knowledge_skipped` and the full-text table `knowledge_fts`; migration `knowledge_index`). Every statement is bound to
//! one organisation, so one organisation never reads or changes another's rows.

use super::{db_err, SqliteTx};
use crate::model::MemberScope;
use crate::store::knowledge::{KnEntry, KnEntryHead, KnFolder, KnHit, KnRepo};
use mini_contract::{MiniError, MiniResult};
use rusqlite::{params, Row};
use serde_json::Value;

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS knowledge_repo(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  config_json TEXT NOT NULL, indexed_commit TEXT NULL, folders_digest TEXT NULL,
  last_sync_at INTEGER NULL, last_error TEXT NULL, last_error_at INTEGER NULL, unreachable_since INTEGER NULL,
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS knowledge_folders(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  path TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NULL, ws_id TEXT NULL,
  rules_json TEXT NOT NULL, rules_from TEXT NOT NULL, fault TEXT NULL, commit_id TEXT NOT NULL,
  PRIMARY KEY(org_id, path));
CREATE TABLE IF NOT EXISTS knowledge_entries(
  id INTEGER PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  path TEXT NOT NULL, folder TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL,
  share TEXT NULL, pin TEXT NULL, url TEXT NULL, commit_id TEXT NOT NULL, author TEXT NOT NULL,
  updated_at INTEGER NOT NULL, body TEXT NOT NULL,
  UNIQUE(org_id, path));
CREATE INDEX IF NOT EXISTS knowledge_entries_folder ON knowledge_entries(org_id, folder);
CREATE TABLE IF NOT EXISTS knowledge_skipped(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  path TEXT NOT NULL, reason TEXT NOT NULL,
  PRIMARY KEY(org_id, path));
CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
  title, body, content='knowledge_entries', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS knowledge_entries_ai AFTER INSERT ON knowledge_entries BEGIN
  INSERT INTO knowledge_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
CREATE TRIGGER IF NOT EXISTS knowledge_entries_ad AFTER DELETE ON knowledge_entries BEGIN
  INSERT INTO knowledge_fts(knowledge_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
END;
CREATE TRIGGER IF NOT EXISTS knowledge_entries_au AFTER UPDATE ON knowledge_entries BEGIN
  INSERT INTO knowledge_fts(knowledge_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
  INSERT INTO knowledge_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
"#;

const REPO_COLS: &str = "org_id, config_json, indexed_commit, folders_digest, last_sync_at, last_error, last_error_at, \
                         unreachable_since, updated_by, updated_at";
const FOLDER_COLS: &str = "org_id, path, scope_kind, scope_id, ws_id, rules_json, rules_from, fault, commit_id";
/// The head columns, qualified so they can follow a join; `e` is `knowledge_entries`.
const HEAD_COLS: &str = "e.path, e.folder, e.title, e.kind, e.share, e.pin, e.url, e.commit_id, e.author, e.updated_at";

fn json_col(r: &Row, i: usize) -> rusqlite::Result<Value> {
    let text: String = r.get(i)?;
    serde_json::from_str(&text)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, Box::new(e)))
}

fn json_text(v: &Value) -> MiniResult<String> {
    serde_json::to_string(v).map_err(|e| MiniError::internal(format!("knowledge row is not JSON: {e}")))
}

fn repo_row(r: &Row) -> rusqlite::Result<KnRepo> {
    Ok(KnRepo {
        org_id: r.get(0)?,
        config: json_col(r, 1)?,
        indexed_commit: r.get(2)?,
        folders_digest: r.get(3)?,
        last_sync_at: r.get(4)?,
        last_error: r.get(5)?,
        last_error_at: r.get(6)?,
        unreachable_since: r.get(7)?,
        updated_by: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

fn folder_row(r: &Row) -> rusqlite::Result<KnFolder> {
    Ok(KnFolder {
        org_id: r.get(0)?,
        path: r.get(1)?,
        scope_kind: r.get(2)?,
        scope_id: r.get(3)?,
        ws_id: r.get(4)?,
        rules: json_col(r, 5)?,
        rules_from: r.get(6)?,
        fault: r.get(7)?,
        commit_id: r.get(8)?,
    })
}

/// Reads the ten head columns starting at column 0.
fn head_row(r: &Row) -> rusqlite::Result<KnEntryHead> {
    Ok(KnEntryHead {
        path: r.get(0)?,
        folder: r.get(1)?,
        title: r.get(2)?,
        kind: r.get(3)?,
        share: r.get(4)?,
        pin: r.get(5)?,
        url: r.get(6)?,
        commit_id: r.get(7)?,
        author: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

impl SqliteTx<'_> {
    pub fn kn_repo(&mut self, org_id: &str) -> MiniResult<Option<KnRepo>> {
        self.one(&format!("SELECT {REPO_COLS} FROM knowledge_repo WHERE org_id = ?1"), [org_id], repo_row)
    }
    pub fn kn_put_repo(&mut self, r: &KnRepo) -> MiniResult<()> {
        self.exec(
            &format!(
                "INSERT INTO knowledge_repo({REPO_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10) \
                 ON CONFLICT(org_id) DO UPDATE SET config_json = excluded.config_json, \
                 indexed_commit = excluded.indexed_commit, folders_digest = excluded.folders_digest, \
                 last_sync_at = excluded.last_sync_at, last_error = excluded.last_error, \
                 last_error_at = excluded.last_error_at, unreachable_since = excluded.unreachable_since, \
                 updated_by = excluded.updated_by, updated_at = excluded.updated_at"
            ),
            params![
                r.org_id,
                json_text(&r.config)?,
                r.indexed_commit,
                r.folders_digest,
                r.last_sync_at,
                r.last_error,
                r.last_error_at,
                r.unreachable_since,
                r.updated_by,
                r.updated_at
            ],
        )?;
        Ok(())
    }
    pub fn kn_delete_repo(&mut self, org_id: &str) -> MiniResult<()> {
        // Entries go through DELETE so the trigger takes their full-text rows with them.
        self.exec("DELETE FROM knowledge_entries WHERE org_id = ?1", [org_id])?;
        self.exec("DELETE FROM knowledge_folders WHERE org_id = ?1", [org_id])?;
        self.exec("DELETE FROM knowledge_skipped WHERE org_id = ?1", [org_id])?;
        self.exec("DELETE FROM knowledge_repo WHERE org_id = ?1", [org_id])?;
        Ok(())
    }
    pub fn kn_connected_orgs(&mut self) -> MiniResult<Vec<String>> {
        self.many("SELECT org_id FROM knowledge_repo ORDER BY org_id", [], |r| r.get(0))
    }
    pub fn kn_replace_folders(&mut self, org_id: &str, rows: &[KnFolder]) -> MiniResult<()> {
        self.exec("DELETE FROM knowledge_folders WHERE org_id = ?1", [org_id])?;
        for f in rows {
            // The org of the call, not the row's own, so a row can never land in another organisation.
            self.exec(
                &format!("INSERT INTO knowledge_folders({FOLDER_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)"),
                params![
                    org_id,
                    f.path,
                    f.scope_kind,
                    f.scope_id,
                    f.ws_id,
                    json_text(&f.rules)?,
                    f.rules_from,
                    f.fault,
                    f.commit_id
                ],
            )?;
        }
        Ok(())
    }
    pub fn kn_folders(&mut self, org_id: &str) -> MiniResult<Vec<KnFolder>> {
        self.many(&format!("SELECT {FOLDER_COLS} FROM knowledge_folders WHERE org_id = ?1 ORDER BY path"), [org_id], folder_row)
    }
    pub fn kn_upsert_entry(&mut self, e: &KnEntry) -> MiniResult<()> {
        let h = &e.head;
        // An update, not a delete and insert, so the row keeps its id and the update trigger swaps its full-text row.
        self.exec(
            "INSERT INTO knowledge_entries(org_id, path, folder, title, kind, share, pin, url, commit_id, author, \
             updated_at, body) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12) \
             ON CONFLICT(org_id, path) DO UPDATE SET folder = excluded.folder, title = excluded.title, \
             kind = excluded.kind, share = excluded.share, pin = excluded.pin, url = excluded.url, \
             commit_id = excluded.commit_id, author = excluded.author, updated_at = excluded.updated_at, \
             body = excluded.body",
            params![
                e.org_id, h.path, h.folder, h.title, h.kind, h.share, h.pin, h.url, h.commit_id, h.author, h.updated_at,
                e.body
            ],
        )?;
        Ok(())
    }
    pub fn kn_delete_entry(&mut self, org_id: &str, path: &str) -> MiniResult<()> {
        self.exec("DELETE FROM knowledge_entries WHERE org_id = ?1 AND path = ?2", [org_id, path])?;
        Ok(())
    }
    pub fn kn_entry(&mut self, org_id: &str, path: &str) -> MiniResult<Option<KnEntry>> {
        self.one(
            &format!("SELECT {HEAD_COLS}, e.body FROM knowledge_entries e WHERE e.org_id = ?1 AND e.path = ?2"),
            [org_id, path],
            |r| Ok(KnEntry { org_id: org_id.to_string(), head: head_row(r)?, body: r.get(10)? }),
        )
    }
    pub fn kn_entries_in(&mut self, org_id: &str, folder: &str) -> MiniResult<Vec<KnEntryHead>> {
        self.many(
            &format!(
                "SELECT {HEAD_COLS} FROM knowledge_entries e WHERE e.org_id = ?1 AND e.folder = ?2 \
                 ORDER BY e.title COLLATE NOCASE, e.path"
            ),
            [org_id, folder],
            head_row,
        )
    }
    pub fn kn_entry_paths(&mut self, org_id: &str) -> MiniResult<Vec<String>> {
        self.many("SELECT path FROM knowledge_entries WHERE org_id = ?1 ORDER BY path", [org_id], |r| r.get(0))
    }
    pub fn kn_search(&mut self, org_id: &str, folders: &[String], fts: &str, limit: i64) -> MiniResult<Vec<KnHit>> {
        if folders.is_empty() || limit <= 0 {
            return Ok(Vec::new());
        }
        let folders_json = serde_json::to_string(folders).map_err(|e| MiniError::internal(e.to_string()))?;
        let sql = format!(
            "SELECT {HEAD_COLS}, snippet(knowledge_fts, 1, '', '', '…', 24) \
             FROM knowledge_fts JOIN knowledge_entries e ON e.id = knowledge_fts.rowid \
             WHERE knowledge_fts MATCH ?1 AND e.org_id = ?2 AND e.folder IN (SELECT value FROM json_each(?3)) \
             ORDER BY bm25(knowledge_fts, 4.0, 1.0), e.path LIMIT ?4"
        );
        let mut st = self.tx.prepare_cached(&sql).map_err(db_err)?;
        let rows = st
            .query_map(params![fts, org_id, folders_json, limit], |r| Ok(KnHit { head: head_row(r)?, snippet: r.get(10)? }))
            .map_err(fts_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(fts_err)
    }
    pub fn kn_set_skipped(&mut self, org_id: &str, path: &str, reason: Option<&str>) -> MiniResult<()> {
        match reason {
            Some(reason) => self.exec(
                "INSERT INTO knowledge_skipped(org_id, path, reason) VALUES (?1,?2,?3) \
                 ON CONFLICT(org_id, path) DO UPDATE SET reason = excluded.reason",
                [org_id, path, reason],
            )?,
            None => self.exec("DELETE FROM knowledge_skipped WHERE org_id = ?1 AND path = ?2", [org_id, path])?,
        };
        Ok(())
    }
    pub fn kn_skipped(&mut self, org_id: &str, limit: i64) -> MiniResult<(Vec<(String, String)>, i64)> {
        let rows = self.many(
            "SELECT path, reason FROM knowledge_skipped WHERE org_id = ?1 ORDER BY path LIMIT ?2",
            params![org_id, limit.max(0)],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let total = self
            .one("SELECT COUNT(*) FROM knowledge_skipped WHERE org_id = ?1", [org_id], |r| r.get(0))?
            .unwrap_or(0);
        Ok((rows, total))
    }
    pub fn kn_counts(&mut self, org_id: &str) -> MiniResult<(i64, i64)> {
        let entries = self
            .one("SELECT COUNT(*) FROM knowledge_entries WHERE org_id = ?1", [org_id], |r| r.get(0))?
            .unwrap_or(0);
        let folders = self
            .one("SELECT COUNT(*) FROM knowledge_folders WHERE org_id = ?1", [org_id], |r| r.get(0))?
            .unwrap_or(0);
        Ok((entries, folders))
    }
    pub fn kn_scope_roles(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<(MemberScope, String, String)>> {
        self.many(
            "SELECT 'workspace', m.workspace_id, m.role FROM workspace_members m \
               JOIN workspaces w ON w.id = m.workspace_id WHERE w.org_id = ?1 AND m.user_id = ?2 \
             UNION ALL \
             SELECT 'project', m.project_id, m.role FROM project_members m \
               JOIN projects p ON p.id = m.project_id JOIN workspaces w ON w.id = p.workspace_id \
               WHERE w.org_id = ?1 AND m.user_id = ?2",
            [org_id, user_id],
            |r| {
                let scope = if r.get::<_, String>(0)? == "workspace" { MemberScope::Workspace } else { MemberScope::Project };
                Ok((scope, r.get(1)?, r.get(2)?))
            },
        )
    }
}

/// A query FTS5 cannot parse fails with plain SQLITE_ERROR (the tables are known to exist), and that is the caller's
/// input, not a database failure.
fn fts_err(e: rusqlite::Error) -> MiniError {
    match &e {
        rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::Unknown => {
            MiniError::invalid("the search text is not a valid query")
        }
        _ => db_err(e),
    }
}

#[cfg(test)]
mod tests {
    use crate::model::MemberScope;
    use crate::store::knowledge::{KnEntry, KnEntryHead, KnFolder, KnRepo};
    use crate::store::sqlite::SqliteBackend;
    use crate::store::Store;
    use rusqlite::Connection;
    use serde_json::json;
    use std::path::Path;
    use std::sync::Arc;

    /// A migrated store with orgs `a` and `b`, users u/v, and in each org a workspace and a project.
    fn open(dir: &Path) -> Store {
        let path = dir.join("portal.db");
        let backend = SqliteBackend::open(&path, 1).unwrap();
        Connection::open(&path)
            .unwrap()
            .execute_batch(
                "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES
                   ('usr_u','u@b.c','U','x',0,1),('usr_v','v@b.c','V','x',0,1);
                 INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('a','acme','Acme',1,'usr_u'),('b','beta','Beta',1,'usr_u');
                 INSERT INTO workspaces(id,org_id,slug,name,created_at,created_by) VALUES('wa','a','eng','Eng',1,'usr_u'),('wb','b','eng','Eng',1,'usr_u');
                 INSERT INTO projects(id,workspace_id,slug,name,created_at,created_by) VALUES('pa','wa','app','App',1,'usr_u'),('pb','wb','app','App',1,'usr_u');",
            )
            .unwrap();
        Store::new(Arc::new(backend))
    }

    fn repo(org: &str) -> KnRepo {
        KnRepo {
            org_id: org.into(),
            config: json!({"url": "https://example.com/r.git", "branch": "main"}),
            indexed_commit: Some("abc".into()),
            folders_digest: Some("dig".into()),
            last_sync_at: Some(5),
            last_error: Some("boom".into()),
            last_error_at: Some(6),
            unreachable_since: Some(7),
            updated_by: "usr_u".into(),
            updated_at: 8,
        }
    }

    fn folder(org: &str, path: &str) -> KnFolder {
        KnFolder {
            org_id: org.into(),
            path: path.into(),
            scope_kind: "workspace".into(),
            scope_id: Some("eng".into()),
            ws_id: Some("wa".into()),
            rules: json!({"read": [], "propose": [], "approve": [], "share": "org"}),
            rules_from: "ACCESS".into(),
            fault: None,
            commit_id: "c1".into(),
        }
    }

    fn entry(org: &str, path: &str, title: &str, body: &str) -> KnEntry {
        let folder = path.rsplit_once('/').map_or("", |(f, _)| f).to_string();
        KnEntry {
            org_id: org.into(),
            head: KnEntryHead {
                path: path.into(),
                folder,
                title: title.into(),
                kind: "note".into(),
                share: Some("org".into()),
                pin: None,
                url: None,
                commit_id: "c1".into(),
                author: "Vinny".into(),
                updated_at: 9,
            },
            body: body.into(),
        }
    }

    async fn hits(s: &Store, org: &str, folders: &[&str], q: &str) -> Vec<String> {
        let (org, q) = (org.to_string(), q.to_string());
        let folders: Vec<String> = folders.iter().map(|f| f.to_string()).collect();
        s.write(move |tx| Ok(tx.kn_search(&org, &folders, &q, 20)?.into_iter().map(|h| h.head.path).collect()))
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn repo_round_trips_and_delete_clears_the_org() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        let r = repo("a");
        let (got, other) = s
            .write(move |tx| {
                tx.kn_put_repo(&r)?;
                tx.kn_put_repo(&repo("b"))?;
                tx.kn_replace_folders("a", &[folder("a", "org")])?;
                tx.kn_replace_folders("b", &[folder("b", "org")])?;
                tx.kn_upsert_entry(&entry("a", "org/vpn.md", "VPN", "tunnel"))?;
                tx.kn_upsert_entry(&entry("b", "org/vpn.md", "VPN", "tunnel"))?;
                tx.kn_set_skipped("a", "org/big.md", Some("too large"))?;
                tx.kn_set_skipped("b", "org/big.md", Some("too large"))?;
                Ok((tx.kn_repo("a")?, tx.kn_repo("b")?))
            })
            .await
            .unwrap();
        assert_eq!(got, Some(repo("a")));
        assert_eq!(other, Some(repo("b")));
        s.write(|tx| {
            tx.kn_delete_repo("a")?;
            assert_eq!(tx.kn_repo("a")?, None);
            assert!(tx.kn_folders("a")?.is_empty());
            assert_eq!(tx.kn_entry("a", "org/vpn.md")?, None);
            assert_eq!(tx.kn_counts("a")?, (0, 0));
            assert_eq!(tx.kn_skipped("a", 10)?, (vec![], 0));
            assert!(tx.kn_search("a", &["org".into()], "\"tunnel\"", 10)?.is_empty());
            assert_eq!(tx.kn_repo("b")?, Some(repo("b")));
            assert_eq!(tx.kn_folders("b")?.len(), 1);
            assert!(tx.kn_entry("b", "org/vpn.md")?.is_some());
            assert_eq!(tx.kn_counts("b")?, (1, 1));
            assert_eq!(tx.kn_skipped("b", 10)?.1, 1);
            assert_eq!(tx.kn_search("b", &["org".into()], "\"tunnel\"", 10)?.len(), 1);
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn put_repo_replaces_and_connected_orgs_lists_each_once() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        s.write(|tx| {
            assert!(tx.kn_connected_orgs()?.is_empty());
            tx.kn_put_repo(&repo("b"))?;
            tx.kn_put_repo(&repo("a"))?;
            let mut changed = repo("a");
            changed.indexed_commit = None;
            changed.last_error = None;
            tx.kn_put_repo(&changed)?;
            assert_eq!(tx.kn_repo("a")?, Some(changed));
            assert_eq!(tx.kn_connected_orgs()?, vec!["a".to_string(), "b".to_string()]);
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn upsert_replaces_by_path_and_search_follows() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        s.write(|tx| tx.kn_upsert_entry(&entry("a", "org/vpn.md", "VPN", "old tunnel"))).await.unwrap();
        assert_eq!(hits(&s, "a", &["org"], "\"tunnel\"").await, vec!["org/vpn.md"]);
        s.write(|tx| tx.kn_upsert_entry(&entry("a", "org/vpn.md", "VPN", "new gateway"))).await.unwrap();
        assert!(hits(&s, "a", &["org"], "\"tunnel\"").await.is_empty());
        assert_eq!(hits(&s, "a", &["org"], "\"gateway\"").await, vec!["org/vpn.md"]);
        let counts = s.write(|tx| tx.kn_counts("a")).await.unwrap();
        assert_eq!(counts, (1, 0), "an upsert of the same path keeps one row");
        s.write(|tx| tx.kn_delete_entry("a", "org/vpn.md")).await.unwrap();
        assert!(hits(&s, "a", &["org"], "\"gateway\"").await.is_empty());
        let e = s.write(|tx| tx.kn_entry("a", "org/vpn.md")).await.unwrap();
        assert_eq!(e, None);
    }

    #[tokio::test]
    async fn entries_round_trip_and_list_in_title_order() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        let mut full = entry("a", "org/z.md", "Zebra", "stripes");
        full.head.pin = Some("1".into());
        full.head.url = Some("https://example.com".into());
        full.head.share = None;
        let want = full.clone();
        s.write(move |tx| {
            tx.kn_upsert_entry(&full)?;
            tx.kn_upsert_entry(&entry("a", "org/a.md", "Apple", "fruit"))?;
            tx.kn_upsert_entry(&entry("a", "org/deep/m.md", "Mango", "fruit"))?;
            assert_eq!(tx.kn_entry("a", "org/z.md")?, Some(want));
            let titles: Vec<String> = tx.kn_entries_in("a", "org")?.into_iter().map(|h| h.title).collect();
            assert_eq!(titles, vec!["Apple", "Zebra"]);
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn search_stays_inside_the_folders_given() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        s.write(|tx| {
            tx.kn_upsert_entry(&entry("a", "org/notes.md", "Notes", "release plan"))?;
            tx.kn_upsert_entry(&entry("a", "workspaces/engineering/r.md", "R", "release plan"))
        })
        .await
        .unwrap();
        assert_eq!(hits(&s, "a", &["org"], "\"release\"").await, vec!["org/notes.md"]);
        assert!(hits(&s, "a", &[], "\"release\"").await.is_empty());
        assert_eq!(hits(&s, "a", &["org", "workspaces/engineering"], "\"release\"").await.len(), 2);
    }

    #[tokio::test]
    async fn search_stays_inside_the_org() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        s.write(|tx| {
            tx.kn_upsert_entry(&entry("a", "org/a-only.md", "A", "release"))?;
            tx.kn_upsert_entry(&entry("b", "org/b-only.md", "B", "release"))
        })
        .await
        .unwrap();
        assert_eq!(hits(&s, "a", &["org"], "\"release\"").await, vec!["org/a-only.md"]);
        assert_eq!(hits(&s, "b", &["org"], "\"release\"").await, vec!["org/b-only.md"]);
    }

    #[tokio::test]
    async fn every_other_query_stays_inside_its_org_too() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        s.write(|tx| {
            // The same paths in both orgs, with different content.
            tx.kn_upsert_entry(&entry("a", "org/x.md", "A title", "alpha"))?;
            tx.kn_upsert_entry(&entry("b", "org/x.md", "B title", "beta"))?;
            tx.kn_replace_folders("a", &[folder("a", "org"), folder("a", "org/more")])?;
            tx.kn_replace_folders("b", &[folder("b", "org")])?;
            tx.kn_set_skipped("a", "org/s.md", Some("a reason"))?;
            tx.kn_set_skipped("b", "org/s.md", Some("b reason"))?;

            // Reads see their own org's row.
            assert_eq!(tx.kn_entry("a", "org/x.md")?.unwrap().head.title, "A title");
            assert_eq!(tx.kn_entry("b", "org/x.md")?.unwrap().head.title, "B title");
            assert_eq!(tx.kn_entries_in("b", "org")?.len(), 1);
            assert_eq!(tx.kn_folders("b")?.len(), 1);
            assert_eq!(tx.kn_counts("a")?, (1, 2));
            assert_eq!(tx.kn_counts("b")?, (1, 1));
            assert_eq!(tx.kn_skipped("a", 10)?, (vec![("org/s.md".to_string(), "a reason".to_string())], 1));
            assert_eq!(tx.kn_skipped("b", 10)?, (vec![("org/s.md".to_string(), "b reason".to_string())], 1));

            // A write for one org leaves the other's rows alone.
            tx.kn_replace_folders("a", &[])?;
            assert_eq!(tx.kn_folders("b")?.len(), 1);
            tx.kn_set_skipped("a", "org/s.md", None)?;
            assert_eq!(tx.kn_skipped("b", 10)?.1, 1);
            tx.kn_delete_entry("a", "org/x.md")?;
            assert!(tx.kn_entry("b", "org/x.md")?.is_some());
            assert_eq!(tx.kn_search("b", &["org".into()], "\"beta\"", 10)?.len(), 1);
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn title_outranks_body() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        s.write(|tx| {
            tx.kn_upsert_entry(&entry("a", "org/body.md", "Plan", "the release is next week"))?;
            tx.kn_upsert_entry(&entry("a", "org/title.md", "Release", "the plan is next week"))
        })
        .await
        .unwrap();
        assert_eq!(hits(&s, "a", &["org"], "\"release\"").await, vec!["org/title.md", "org/body.md"]);
    }

    #[tokio::test]
    async fn search_gives_a_snippet_honours_the_limit_and_refuses_bad_syntax() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        let (found, limited, bad) = s
            .write(|tx| {
                tx.kn_upsert_entry(&entry("a", "org/one.md", "One", "the tunnel opens"))?;
                tx.kn_upsert_entry(&entry("a", "org/two.md", "Two", "another tunnel"))?;
                let f = ["org".to_string()];
                Ok((
                    tx.kn_search("a", &f, "\"tunnel\"", 10)?,
                    tx.kn_search("a", &f, "\"tunnel\"", 1)?.len(),
                    tx.kn_search("a", &f, "\"unterminated", 10),
                ))
            })
            .await
            .unwrap();
        assert_eq!(found.len(), 2);
        assert!(found.iter().all(|h| h.snippet.contains("tunnel")));
        assert_eq!(limited, 1);
        assert_eq!(bad.unwrap_err().code, mini_contract::ErrorCode::InvalidInput);
    }

    #[tokio::test]
    async fn replace_folders_swaps_the_whole_set() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        s.write(|tx| {
            tx.kn_replace_folders("a", &[folder("a", "org"), folder("a", "workspaces/x")])?;
            let paths: Vec<String> = tx.kn_folders("a")?.into_iter().map(|f| f.path).collect();
            assert_eq!(paths, vec!["org", "workspaces/x"]);
            let mut faulty = folder("a", "projects/y");
            faulty.fault = Some("bad ACCESS".into());
            faulty.scope_id = None;
            faulty.ws_id = None;
            tx.kn_replace_folders("a", &[faulty.clone()])?;
            assert_eq!(tx.kn_folders("a")?, vec![faulty]);
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn skipped_reports_total_beyond_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        s.write(|tx| {
            for p in ["org/c.md", "org/a.md", "org/b.md"] {
                tx.kn_set_skipped("a", p, Some("too large"))?;
            }
            let (rows, total) = tx.kn_skipped("a", 2)?;
            assert_eq!(total, 3);
            assert_eq!(rows.len(), 2);
            tx.kn_set_skipped("a", "org/a.md", Some("changed reason"))?;
            assert_eq!(tx.kn_skipped("a", 10)?.1, 3, "a second record for a path replaces the first");
            tx.kn_set_skipped("a", "org/a.md", None)?;
            assert_eq!(tx.kn_skipped("a", 10)?.1, 2);
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn entry_paths_lists_every_folder_of_one_org_in_path_order() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        s.write(|tx| {
            for p in ["workspaces/eng/z.md", "org/b.md", "README.md", "org/a.md"] {
                tx.kn_upsert_entry(&entry("a", p, "T", "x"))?;
            }
            tx.kn_upsert_entry(&entry("b", "org/other.md", "T", "x"))?;
            assert_eq!(
                tx.kn_entry_paths("a")?,
                ["README.md", "org/a.md", "org/b.md", "workspaces/eng/z.md"]
            );
            assert_eq!(tx.kn_entry_paths("b")?, ["org/other.md"]);
            assert!(tx.kn_entry_paths("nobody")?.is_empty());
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn scope_roles_lists_workspace_and_project_memberships_of_one_org_only() {
        let dir = tempfile::tempdir().unwrap();
        let s = open(dir.path());
        s.write(|tx| {
            tx.set_scope_member(MemberScope::Workspace, "wa", "usr_u", "lead")?;
            tx.set_scope_member(MemberScope::Project, "pa", "usr_u", "member")?;
            tx.set_scope_member(MemberScope::Workspace, "wb", "usr_u", "member")?;
            tx.set_scope_member(MemberScope::Project, "pb", "usr_u", "member")?;
            tx.set_scope_member(MemberScope::Workspace, "wa", "usr_v", "member")?;
            let mut got = tx.kn_scope_roles("a", "usr_u")?;
            got.sort_by(|x, y| x.1.cmp(&y.1));
            assert_eq!(
                got,
                vec![
                    (MemberScope::Project, "pa".to_string(), "member".to_string()),
                    (MemberScope::Workspace, "wa".to_string(), "lead".to_string()),
                ]
            );
            assert_eq!(tx.kn_scope_roles("b", "usr_u")?.len(), 2);
            assert_eq!(tx.kn_scope_roles("a", "usr_v")?.len(), 1);
            assert!(tx.kn_scope_roles("a", "nobody")?.is_empty());
            Ok(())
        })
        .await
        .unwrap();
    }

    #[test]
    fn the_migration_runs_twice() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("portal.db");
        drop(SqliteBackend::open(&path, 1).unwrap());
        drop(SqliteBackend::open(&path, 1).unwrap());
        let c = Connection::open(&path).unwrap();
        let n: i64 = c
            .query_row("SELECT COUNT(*) FROM schema_migrations WHERE name = 'knowledge_index'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1);
    }
}
