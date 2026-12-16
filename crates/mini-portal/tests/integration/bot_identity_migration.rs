//! A store from before team bots had a tagline and a look (`fixtures/migrate-from/bot-identity.sql`, two bots and no
//! identity) opens, records the migration, reads its old bots as having neither, takes an identity, and is left alone by
//! a second open.

use mini_portal::service::bots::stored_look;
use mini_portal::store::sqlite::SqliteBackend;
use mini_portal::store::Store;
use rusqlite::Connection;
use std::path::Path;
use std::sync::Arc;

const FIXTURE: &str = include_str!("../fixtures/migrate-from/bot-identity.sql");

fn open(path: &Path) -> Store {
    Store::new(Arc::new(SqliteBackend::open(path, 1).expect("the store opens and migrates")))
}

fn names(path: &Path) -> Vec<String> {
    let c = Connection::open(path).unwrap();
    let mut st = c.prepare("SELECT name FROM schema_migrations ORDER BY name").unwrap();
    let rows = st.query_map([], |r| r.get(0)).unwrap();
    rows.map(Result::unwrap).collect()
}

fn bot_rows(path: &Path) -> Vec<(String, String, Option<String>, i64)> {
    let c = Connection::open(path).unwrap();
    let mut st = c.prepare("SELECT id, tagline, look_json, updated_at FROM org_bots ORDER BY id").unwrap();
    let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap();
    rows.map(Result::unwrap).collect()
}

#[test]
fn an_old_store_gets_the_identity_columns_and_its_bots_read_without_one() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("old.db");
    Connection::open(&path).unwrap().execute_batch(FIXTURE).unwrap();
    assert!(!names(&path).contains(&"bot_identity".to_string()), "the fixture predates the migration");

    let store = open(&path);
    assert!(names(&path).contains(&"bot_identity".to_string()), "the migration is recorded");

    // The old bots keep what they had and read with no tagline and no look.
    let old = store.write_blocking(|tx| tx.bot_by_id("bot_triage")).unwrap().expect("the old bot is still there");
    assert_eq!((old.name.as_str(), old.role.as_str(), old.tagline.as_str()), ("Triage bot", "Sorts new requests", ""));
    assert!(stored_look(&old).is_none());

    // It can then be given an identity and read back.
    let mut bot = old;
    bot.tagline = "Sorts the inbox".to_string();
    bot.look_json = Some(r#"{"seed":"triage","hue":200,"glyph":"T"}"#.to_string());
    bot.updated_at = 5000;
    store.write_blocking(|tx| tx.update_bot(&bot)).unwrap();
    let back = store.write_blocking(|tx| tx.bot_by_id("bot_triage")).unwrap().unwrap();
    assert_eq!(back.tagline, "Sorts the inbox");
    assert_eq!(stored_look(&back), Some(serde_json::json!({"seed": "triage", "hue": 200, "glyph": "T"})));
    // The other bot is untouched.
    let other = store.write_blocking(|tx| tx.bot_by_id("bot_digest")).unwrap().unwrap();
    assert_eq!((other.tagline.as_str(), stored_look(&other)), ("", None));
    drop(store);

    // Opening the migrated store again changes nothing: not its migrations, not a row.
    let (names_before, rows_before) = (names(&path), bot_rows(&path));
    drop(open(&path));
    assert_eq!(names(&path), names_before);
    assert_eq!(bot_rows(&path), rows_before);
    assert_eq!(rows_before.iter().find(|r| r.0 == "bot_triage").unwrap().1, "Sorts the inbox", "the identity survived the second open");
}

#[test]
fn a_stored_look_that_does_not_parse_or_is_out_of_range_reads_as_no_look() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("odd.db");
    Connection::open(&path).unwrap().execute_batch(FIXTURE).unwrap();
    let store = open(&path);
    let bad = [
        "not json",
        "[]",
        r#"{"hue":10}"#,
        r#"{"seed":""}"#,
        &format!(r#"{{"seed":"{}"}}"#, "x".repeat(65)),
        r#"{"seed":"a","hue":360}"#,
        r#"{"seed":"a","hue":-1}"#,
        r#"{"seed":"a","hue":1.5}"#,
        r#"{"seed":"a","glyph":"ab"}"#,
    ];
    for raw in bad {
        let mut bot = store.write_blocking(|tx| tx.bot_by_id("bot_digest")).unwrap().unwrap();
        bot.look_json = Some(raw.to_string());
        store.write_blocking(|tx| tx.update_bot(&bot)).unwrap();
        let back = store.write_blocking(|tx| tx.bot_by_id("bot_digest")).unwrap().expect("the bot still reads");
        assert!(stored_look(&back).is_none(), "{raw}");
    }
}
