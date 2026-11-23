//! A store made by `main` as it stood when this branch last merged it (`fixtures/migrate-from/main-knowledge.sql`: the
//! knowledge index is there, a team bot's identity is not) opens with the merged portal. That is the upgrade every
//! existing install takes: `bot_identity` is applied after `knowledge_index`, the schema ends up the one a fresh store
//! has, and the rows `main` wrote (team bots, a knowledge entry and its search index) are all still there.

use mini_portal::service::bots::stored_look;
use mini_portal::store::sqlite::SqliteBackend;
use mini_portal::store::Store;
use rusqlite::Connection;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

const FIXTURE: &str = include_str!("fixtures/migrate-from/main-knowledge.sql");

fn open(path: &Path) -> Store {
    Store::new(Arc::new(SqliteBackend::open(path, 1).expect("the store opens and migrates")))
}

fn names(path: &Path) -> Vec<String> {
    let c = Connection::open(path).unwrap();
    let mut st = c.prepare("SELECT name FROM schema_migrations ORDER BY name").unwrap();
    let rows = st.query_map([], |r| r.get(0)).unwrap();
    rows.map(Result::unwrap).collect()
}

/// Every table with its columns (name, type, not-null, default, in that order) and every index, trigger and view by name.
fn schema(path: &Path) -> BTreeMap<String, Vec<String>> {
    let c = Connection::open(path).unwrap();
    let mut st = c.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").unwrap();
    let things: Vec<(String, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(Result::unwrap).collect();
    let mut out = BTreeMap::new();
    for (kind, name) in things {
        let mut cols = Vec::new();
        if kind == "table" {
            let mut st = c.prepare(&format!("SELECT name, type, \"notnull\", COALESCE(dflt_value, '') FROM pragma_table_info('{name}') ORDER BY name")).unwrap();
            let rows = st.query_map([], |r| Ok(format!("{} {} {} {}", r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?))).unwrap();
            cols = rows.map(Result::unwrap).collect();
        }
        out.insert(format!("{kind} {name}"), cols);
    }
    out
}

fn count(path: &Path, sql: &str) -> i64 {
    Connection::open(path).unwrap().query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn a_store_made_by_main_upgrades_to_the_merged_schema_and_keeps_its_rows() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("main.db");
    Connection::open(&path).unwrap().execute_batch(FIXTURE).unwrap();
    let before = names(&path);
    assert!(before.contains(&"knowledge_index".to_string()), "the fixture has main's last migration");
    assert!(!before.contains(&"bot_identity".to_string()), "the fixture predates this branch's migration");

    let store = open(&path);

    // Exactly one migration was applied, and the store now has the names and the schema of a fresh one.
    let after = names(&path);
    let added: Vec<&String> = after.iter().filter(|n| !before.contains(n)).collect();
    assert_eq!(added, [&"bot_identity".to_string()]);
    let fresh = dir.path().join("fresh.db");
    drop(open(&fresh));
    assert_eq!(after, names(&fresh));
    assert_eq!(schema(&path), schema(&fresh));

    // Main's team bots read with no tagline and no look, and take one.
    let mut bot = store.write_blocking(|tx| tx.bot_by_id("bot_triage")).unwrap().expect("main's bot is still there");
    assert_eq!((bot.name.as_str(), bot.role.as_str(), bot.tagline.as_str()), ("Triage bot", "Sorts new requests", ""));
    assert!(stored_look(&bot).is_none());
    bot.tagline = "Sorts the inbox".to_string();
    bot.look_json = Some(r#"{"seed":"triage","hue":200,"glyph":"T"}"#.to_string());
    store.write_blocking(|tx| tx.update_bot(&bot)).unwrap();
    let back = store.write_blocking(|tx| tx.bot_by_id("bot_triage")).unwrap().unwrap();
    assert_eq!(back.tagline, "Sorts the inbox");
    assert_eq!(stored_look(&back), Some(serde_json::json!({"seed": "triage", "hue": 200, "glyph": "T"})));
    drop(store);

    // Main's knowledge rows are untouched and its search index still answers.
    assert_eq!(count(&path, "SELECT COUNT(*) FROM knowledge_repo WHERE org_id = 'org_acme' AND indexed_commit = 'c0ffee1'"), 1);
    assert_eq!(count(&path, "SELECT COUNT(*) FROM knowledge_folders"), 1);
    assert_eq!(count(&path, "SELECT COUNT(*) FROM knowledge_skipped"), 1);
    assert_eq!(count(&path, "SELECT COUNT(*) FROM knowledge_entries WHERE path = 'handbook/leave.md' AND title = 'Leave policy'"), 1);
    assert_eq!(count(&path, "SELECT COUNT(*) FROM knowledge_fts WHERE knowledge_fts MATCH 'leave'"), 1);
    assert_eq!(count(&path, "SELECT COUNT(*) FROM pragma_foreign_key_check"), 0);
}

#[test]
fn opening_the_upgraded_store_again_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("main.db");
    Connection::open(&path).unwrap().execute_batch(FIXTURE).unwrap();
    drop(open(&path));
    let (names_once, schema_once) = (names(&path), schema(&path));
    drop(open(&path));
    assert_eq!(names(&path), names_once);
    assert_eq!(schema(&path), schema_once);
    assert_eq!(count(&path, "SELECT COUNT(*) FROM org_bots WHERE tagline = '' AND look_json IS NULL"), 2);
}
