//! A portal store left by each branch merged here migrates to the integrated schema: base + company structure
//! (`company-foundation`, numbered), base + bot work (`bot-work`, named), base + federation (`federation`, numbered). Each
//! fixture in `tests/fixtures/migrate-from` was made by that branch's own migrations, then given the same sample rows plus
//! rows for what the branch added, and dumped. After the migration the store has every table, column, constraint and index
//! a fresh store has, the name of every migration, and every row it held: the one exception is by design, older
//! assignment notifications for the same task and person, which bot work keeps once per task (the newest).

use mini_portal::store::sqlite::{SqliteBackend, SCHEMA_VERSION};
use rusqlite::{types::Value, Connection};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

const FIXTURES: &[(&str, &str)] = &[
    ("company-foundation", include_str!("fixtures/migrate-from/company-foundation.sql")),
    ("bot-work", include_str!("fixtures/migrate-from/bot-work.sql")),
    ("federation", include_str!("fixtures/migrate-from/federation.sql")),
];

/// The notifications the merge drops on purpose: an older `task_assigned` row for a task and person that has a newer one.
const COLLAPSED: &[&str] = &["ntf_assign_old"];

fn migrated(path: &Path) -> Connection {
    drop(SqliteBackend::open(path, 1).expect("the store opens and migrates"));
    Connection::open(path).unwrap()
}

fn tables(c: &Connection) -> Vec<String> {
    let mut st = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").unwrap();
    let rows = st.query_map([], |r| r.get(0)).unwrap();
    rows.map(Result::unwrap).collect()
}

/// A table's definitions (columns with their constraints, table constraints), whitespace folded, in any order: a column a
/// branch added later sits at the end of its table, wherever a fresh store has it.
fn definitions(sql: &str) -> BTreeSet<String> {
    let body = &sql[sql.find('(').unwrap() + 1..sql.rfind(')').unwrap()];
    let (mut parts, mut depth, mut cur) = (BTreeSet::new(), 0, String::new());
    for ch in body.chars() {
        match ch {
            '(' => depth += 1,
            ')' => depth -= 1,
            ',' if depth == 0 => {
                parts.insert(fold(&cur));
                cur.clear();
                continue;
            }
            _ => {}
        }
        cur.push(ch);
    }
    parts.insert(fold(&cur));
    parts
}

fn fold(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").replace("( ", "(").replace(" )", ")")
}

/// Every table's definitions and every index's statement.
fn schema(c: &Connection) -> (BTreeMap<String, BTreeSet<String>>, BTreeMap<String, String>) {
    let mut st = c.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").unwrap();
    let rows: Vec<(String, String, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().map(Result::unwrap).collect();
    let mut t = BTreeMap::new();
    let mut i = BTreeMap::new();
    for (kind, name, sql) in rows {
        match kind.as_str() {
            "table" => {
                t.insert(name, definitions(&sql));
            }
            "index" => {
                i.insert(name, fold(&sql.replace("IF NOT EXISTS ", "")));
            }
            _ => {}
        }
    }
    (t, i)
}

type Row = BTreeMap<String, Value>;

fn rows(c: &Connection) -> BTreeMap<String, Vec<Row>> {
    let mut all = BTreeMap::new();
    for t in tables(c) {
        let mut st = c.prepare(&format!("SELECT * FROM \"{t}\"")).unwrap();
        let cols: Vec<String> = st.column_names().into_iter().map(String::from).collect();
        let list: Vec<Row> = st
            .query_map([], |r| Ok(cols.iter().enumerate().map(|(i, c)| (c.clone(), r.get::<_, Value>(i).unwrap())).collect()))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        all.insert(t, list);
    }
    all
}

fn id_of(r: &Row) -> Option<&str> {
    match r.get("id") {
        Some(Value::Text(s)) => Some(s),
        _ => None,
    }
}

fn names(c: &Connection) -> BTreeSet<String> {
    let mut st = c.prepare("SELECT name FROM schema_migrations").unwrap();
    let rows = st.query_map([], |r| r.get(0)).unwrap();
    rows.map(Result::unwrap).collect()
}

fn text(c: &Connection, sql: &str) -> String {
    c.query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn a_store_from_each_merged_branch_migrates_to_the_integrated_schema_keeping_its_rows() {
    let dir = tempfile::tempdir().unwrap();
    let fresh = migrated(&dir.path().join("fresh.db"));
    let (want_tables, want_indexes) = schema(&fresh);
    let want_names = names(&fresh);
    assert_eq!(want_names.len() as i64, SCHEMA_VERSION);

    for (branch, dump) in FIXTURES {
        let path = dir.path().join(format!("{branch}.db"));
        let before = {
            let c = Connection::open(&path).unwrap();
            c.execute_batch(dump).unwrap();
            let v: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
            assert!(v > 16 && v < SCHEMA_VERSION, "{branch}: a store from before the merge ({v})");
            rows(&c)
        };
        let c = migrated(&path);
        let (got_tables, got_indexes) = schema(&c);

        // every table with every column and constraint, and every index, as a fresh store has them; nothing else
        assert_eq!(got_tables.keys().collect::<Vec<_>>(), want_tables.keys().collect::<Vec<_>>(), "{branch}: tables");
        for (t, defs) in &want_tables {
            assert_eq!(&got_tables[t], defs, "{branch}: table {t}");
        }
        assert_eq!(got_indexes, want_indexes, "{branch}: indexes");
        assert_eq!(names(&c), want_names, "{branch}: every migration is recorded by name");
        assert_eq!(c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), SCHEMA_VERSION, "{branch}");
        assert_eq!(c.query_row("PRAGMA foreign_key_check", [], |_| Ok(())).ok(), None, "{branch}: no dangling references");

        // every row it held, with every value it had (a migration may add columns, never change what was there)
        let after = rows(&c);
        for (t, old) in &before {
            if t == "schema_migrations" {
                continue;
            }
            let new = &after[t];
            for r in old {
                if t == "org_notifications" && id_of(r).is_some_and(|id| COLLAPSED.contains(&id)) {
                    assert!(!new.iter().any(|n| id_of(n) == id_of(r)), "{branch}: the older assignment notification was kept");
                    continue;
                }
                let kept = new.iter().any(|n| r.iter().all(|(k, v)| n.get(k) == Some(v)));
                assert!(kept, "{branch}: a row of {t} was lost or changed: {r:?}");
            }
            let dropped = old.iter().filter(|r| t == "org_notifications" && id_of(r).is_some_and(|id| COLLAPSED.contains(&id))).count();
            assert_eq!(new.len(), old.len() - dropped, "{branch}: rows of {t}");
        }

        // what each branch wrote, read through the columns the merge brought
        assert_eq!(text(&c, "SELECT kind || ':' || COALESCE(read_at, 'unread') FROM org_notifications WHERE id = 'ntf_assign_new'"), "task_assigned:unread", "{branch}");
        match *branch {
            "company-foundation" => {
                // bot work's migrations ran over it: a task from before is its creator's words
                assert_eq!(text(&c, "SELECT content_by_json FROM tasks WHERE id = 'tsk_person'"), r#"["user:usr_op"]"#);
                assert_eq!(text(&c, "SELECT title || '>' || manager_user_id FROM org_members WHERE user_id = 'usr_ben'"), "Engineer>usr_ann");
                assert_eq!(text(&c, "SELECT description || '>' || lead_user_id FROM workspaces WHERE id = 'ws_eng'"), "Builds the product>usr_ann");
                assert_eq!(text(&c, "SELECT project_ids_json FROM invites WHERE id = 'inv_1'"), r#"["prj_launch"]"#);
            }
            "bot-work" => {
                assert_eq!(text(&c, "SELECT work_state || ':' || work_wait || ':' || assigned_by || ':' || assigned_via FROM tasks WHERE id = 'tsk_bot'"), "waiting_owner:start:user:usr_ben:1");
                assert_eq!(text(&c, "SELECT work_state || ':' || held_run FROM tasks WHERE id = 'tsk_held'"), "waiting_owner:run_9", "a held report stays held");
                assert_eq!(text(&c, "SELECT parent_task_id FROM tasks WHERE id = 'tsk_sub'"), "tsk_bot");
                assert_eq!(text(&c, "SELECT kind || ':' || state FROM org_notifications WHERE id = 'ntf_work'"), "task_work:done");
                assert_eq!(text(&c, "SELECT COUNT(*) || '' FROM org_bot_members"), "2");
                // company structure's columns arrive empty
                assert_eq!(text(&c, "SELECT COALESCE(title, 'none') || '>' || description FROM org_members JOIN workspaces ON workspaces.id = 'ws_eng' WHERE user_id = 'usr_ben'"), "none>");
            }
            _ => {
                assert_eq!(text(&c, "SELECT allow_json || ' ' || deny_json FROM fed_org_policy WHERE org_id = 'org_beta'"), r#"["local/org_acme"] ["spam.test"]"#);
                assert_eq!(text(&c, "SELECT from_seq || '' FROM conversation_members WHERE conversation_id = 'cnv_mail' AND address = 'user:usr_ben'"), "2");
                assert_eq!(text(&c, "SELECT sender_id || ':' || state FROM fed_outbox WHERE id = 'fob_1'"), "usr_ann:pending");
                assert_eq!(text(&c, "SELECT origin FROM fed_conversations WHERE conversation_id = 'cnv_copy'"), "local/cnv_mail");
                // bot work's columns arrive empty, and a task from before is its creator's words
                assert_eq!(text(&c, "SELECT COALESCE(work_state, 'none') FROM tasks WHERE id = 'tsk_bot'"), "none");
                assert_eq!(text(&c, "SELECT content_by_json FROM tasks WHERE id = 'tsk_person'"), r#"["user:usr_op"]"#);
            }
        }

        // and opening it again changes nothing
        drop(c);
        let again = migrated(&path);
        assert_eq!(rows(&again), after, "{branch}: a second open changed rows");
        assert_eq!(schema(&again), (got_tables, got_indexes), "{branch}: a second open changed the schema");
    }
}
