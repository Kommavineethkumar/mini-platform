use super::*;
use crate::fs::FsCap;
use crate::testutil::*;
use rusqlite::Connection;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;

struct Fx {
    env: Arc<FakeEnv>,
    _tmp: tempfile::TempDir,
    ws: PathBuf,
    outside: PathBuf,
}
fn fx() -> Fx {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let (ws, outside) = (root.join("ws"), root.join("outside"));
    std::fs::create_dir_all(&ws).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::create_dir_all(root.join("profile")).unwrap();
    Fx {
        env: FakeEnv::new(root.join("profile"), Some(ws.clone())),
        _tmp: tmp,
        ws,
        outside,
    }
}
impl Fx {
    /// As an app that may only read its folder.
    async fn call(&self, op: &str, args: Value) -> MiniResult<Value> {
        self.as_actor(
            Actor::App {
                app_id: "dev.db".into(),
            },
            op,
            args,
        )
        .await
    }
    async fn as_actor(&self, actor: Actor, op: &str, args: Value) -> MiniResult<Value> {
        let env: Arc<dyn HostEnv> = self.env.clone();
        let call = CapCall {
            actor,
            app_id: Some("dev.db".into()),
            context: ctx("local:ws_1"),
            op: op.into(),
            args,
            constraints: json!({ "roots": ["${workspace}"], "mode": "r" }),
            env,
        };
        match FsCap.call(call).await? {
            CapOutput::Json(v) => Ok(v),
            CapOutput::Stream(_) => panic!("a stream"),
        }
    }
    fn shop(&self, name: &str) -> Connection {
        let c = Connection::open(self.ws.join(name)).unwrap();
        c.execute_batch(
            "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT);
             CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), total REAL, note TEXT);
             CREATE TABLE prices (sku TEXT PRIMARY KEY, price INTEGER) WITHOUT ROWID;
             CREATE VIEW big AS SELECT * FROM orders WHERE total > 50;
             INSERT INTO customers VALUES (1, 'Asha', 'Chennai'), (2, 'Bo', NULL), (3, 'Chen 100%', 'Taipei');
             INSERT INTO orders VALUES (1, 1, 9.5, 'gift'), (2, 1, 80, NULL), (3, 2, 120.25, 'late');
             INSERT INTO prices VALUES ('tea', 3), ('cup', 7);",
        )
        .unwrap();
        c
    }
    /// Every file of the workspace: its name, size, time and bytes.
    fn files(&self) -> Vec<(String, std::time::SystemTime, Vec<u8>)> {
        let mut all: Vec<_> = std::fs::read_dir(&self.ws)
            .unwrap()
            .map(|e| {
                let p = e.unwrap().path();
                (
                    p.file_name().unwrap().to_string_lossy().into_owned(),
                    p.metadata().unwrap().modified().unwrap(),
                    std::fs::read(&p).unwrap(),
                )
            })
            .collect();
        all.sort();
        all
    }
}
fn reason(e: &MiniError) -> &str {
    e.detail
        .as_ref()
        .and_then(|d| d["reason"].as_str())
        .unwrap_or("")
}
fn agents() -> [Actor; 2] {
    [
        Actor::Agent {
            run_id: "run_1".into(),
            app_id: "dev.db".into(),
        },
        Actor::External {
            agent_id: "ext_1".into(),
            name: "Tool".into(),
        },
    ]
}

#[tokio::test]
async fn shows_the_tables_their_rows_and_what_points_where_and_touches_nothing() {
    let f = fx();
    drop(f.shop("shop.db"));
    let before = f.files();
    let v = f
        .call("dbTables", json!({ "path": "shop.db" }))
        .await
        .unwrap();
    let names: Vec<&str> = v["tables"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        ["big", "customers", "orders", "prices", "sqlite_schema"]
    );
    let orders = &v["tables"][2];
    assert_eq!(
        (&orders["rows"], &orders["links"]),
        (
            &json!(3),
            &json!([{ "columns": ["customer_id"], "table": "customers", "to": ["id"] }])
        )
    );
    assert_eq!(
        orders["columns"][0],
        json!({ "name": "id", "type": "INTEGER", "key": 1 })
    );
    assert_eq!(
        v["tables"][1]["columns"][1],
        json!({ "name": "name", "type": "TEXT", "required": true })
    );
    assert!(orders["sql"]
        .as_str()
        .unwrap()
        .starts_with("CREATE TABLE orders"));
    assert_eq!(
        (&v["tables"][0]["kind"], &v["tables"][0]["rows"]),
        (&json!("view"), &Value::Null)
    );

    let r = f.call("dbRows", json!({ "path": "shop.db", "table": "orders", "sort": { "column": "total", "down": true }, "limit": 2, "count": true })).await.unwrap();
    assert_eq!(r["columns"], json!(["id", "customer_id", "total", "note"]));
    assert_eq!(
        r["rows"],
        json!([[3, 2, 120.25, "late"], [2, 1, 80.0, null]])
    );
    assert_eq!(
        (&r["total"], &r["keys"][0]),
        (&json!(3), &json!({ "row": "3" }))
    );
    let r = f
        .call(
            "dbRows",
            json!({ "path": "shop.db", "table": "orders", "limit": 2, "offset": 2 }),
        )
        .await
        .unwrap();
    assert_eq!(r["rows"], json!([[3, 2, 120.25, "late"]]));
    // A view and a table without row numbers read the same way.
    assert_eq!(
        f.call("dbRows", json!({ "path": "shop.db", "table": "big" }))
            .await
            .unwrap()["rows"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let r = f
        .call("dbRows", json!({ "path": "shop.db", "table": "prices" }))
        .await
        .unwrap();
    assert_eq!(
        (&r["rows"], &r["keys"][1]),
        (&json!([["cup", 7], ["tea", 3]]), &json!({ "key": ["tea"] }))
    );
    assert_eq!(f.call("dbCell", json!({ "path": "shop.db", "table": "prices", "key": { "key": ["tea"] }, "column": "price" })).await.unwrap()["value"], 3);

    for (table, key, row) in [
        ("orders", json!({ "row": "2" }), json!([[2, 1, 80.0, null]])),
        ("prices", json!({ "key": ["tea"] }), json!([["tea", 3]])),
    ] {
        assert_eq!(
            f.call(
                "dbRows",
                json!({ "path": "shop.db", "table": table, "key": key })
            )
            .await
            .unwrap()["rows"],
            row
        );
    }

    let total = |a: Value| {
        let f = &f;
        async move {
            f.call("dbRows", json!({ "path": "shop.db", "table": a[0], "find": a[1], "where": a[2], "limit": 0, "count": true })).await.unwrap()["total"].clone()
        }
    };
    assert_eq!(total(json!(["customers", "CHE", null])).await, 2);
    assert_eq!(
        total(json!(["customers", "%", null])).await,
        1,
        "% means itself"
    );
    assert_eq!(
        total(json!(["orders", null, [{ "column": "customer_id", "is": "equals", "value": 1 }]]))
            .await,
        2
    );
    assert_eq!(
        total(json!(["orders", null, [{ "column": "customer_id", "is": "equals", "value": "1" }]]))
            .await,
        2,
        "as the column keeps it"
    );
    assert_eq!(total(json!(["orders", null, [{ "column": "note", "is": "empty" }, { "column": "total", "is": "over", "value": 10 }]])).await, 1);
    assert_eq!(f.files(), before, "nothing was made, changed or touched");
}

#[tokio::test]
async fn only_what_read_may_reach() {
    let f = fx();
    drop(f.shop("shop.db"));
    std::fs::copy(f.ws.join("shop.db"), f.outside.join("other.db")).unwrap();
    std::fs::create_dir_all(f.ws.join(".aws")).unwrap();
    std::fs::copy(f.ws.join("shop.db"), f.ws.join(".aws/keys.db")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(f.outside.join("other.db"), f.ws.join("link.db")).unwrap();
    let outside = f.outside.join("other.db").to_string_lossy().into_owned();
    for path in [
        outside.as_str(),
        "../outside/other.db",
        "link.db",
        ".aws/keys.db",
    ] {
        for (op, more) in [
            ("dbTables", json!({})),
            ("dbRows", json!({ "table": "orders" })),
            ("dbQuery", json!({ "sql": "SELECT 1" })),
            ("dbMark", json!({})),
        ] {
            let mut args = more;
            args["path"] = json!(path);
            let e = f.call(op, args).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden, "{op} {path}: {e:?}");
        }
    }
    let e = f
        .call("dbTables", json!({ "path": "nothing.db" }))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
    // Mini's own folder is closed, also when it is the workspace's.
    let env = FakeEnv::new(f.ws.clone(), Some(f.ws.clone()));
    let e = call_cap(
        &env,
        &FsCap,
        Some("dev.db"),
        "local:ws_1",
        "dbTables",
        json!({ "path": "shop.db" }),
        json!({}),
    )
    .await
    .unwrap_err();
    assert_eq!(reason(&e), "mini_profile");
}

#[tokio::test]
async fn an_agent_gets_nothing_whatever_it_asks() {
    let f = fx();
    drop(f.shop("shop.db"));
    let mark = f
        .call("dbMark", json!({ "path": "shop.db" }))
        .await
        .unwrap()["markId"]
        .clone();
    for actor in agents() {
        assert!(actor.is_agentic());
        for op in OPS {
            let e = f.as_actor(actor.clone(), op, json!({ "path": "shop.db", "table": "orders", "sql": "SELECT 1", "markId": mark, "key": { "row": "1" }, "column": "id" })).await.unwrap_err();
            assert_eq!(
                (e.code, reason(&e)),
                (ErrorCode::Forbidden, "agent"),
                "{op}"
            );
        }
    }
}

#[tokio::test]
async fn a_query_can_only_look() {
    let f = fx();
    drop(f.shop("shop.db"));
    let before = f.files();
    let ask = |sql: &str| {
        let (f, sql) = (&f, sql.to_string());
        async move {
            f.call("dbQuery", json!({ "path": "shop.db", "sql": sql }))
                .await
        }
    };
    let r = ask("SELECT city, count(*) AS n FROM customers GROUP BY city ORDER BY n DESC, city; ")
        .await
        .unwrap();
    assert_eq!(
        (&r["columns"], &r["rows"], &r["more"]),
        (
            &json!(["city", "n"]),
            &json!([[null, 1], ["Chennai", 1], ["Taipei", 1]]),
            &json!(false)
        )
    );
    assert_eq!(ask("WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 5) SELECT sum(x) FROM n").await.unwrap()["rows"], json!([[15]]));
    assert_eq!(
        ask("SELECT name FROM pragma_table_info('orders')")
            .await
            .unwrap()["rows"][1],
        json!(["customer_id"])
    );
    let target = f.ws.join("made.db").to_string_lossy().into_owned();
    for sql in [
        "INSERT INTO customers VALUES (9, 'x', 'y')".to_string(),
        "UPDATE orders SET total = 0".into(),
        "DELETE FROM orders".into(),
        "DROP TABLE orders".into(),
        "CREATE TABLE t (a)".into(),
        "CREATE TEMP TABLE t (a)".into(),
        format!("ATTACH '{target}' AS a"),
        format!("VACUUM INTO '{target}'"),
        "PRAGMA journal_mode = WAL".into(),
        "PRAGMA writable_schema = 1".into(),
        "PRAGMA query_only = 0".into(),
        "BEGIN IMMEDIATE".into(),
        "SELECT load_extension('/tmp/x')".into(),
        "REINDEX".into(),
        "ANALYZE".into(),
        "INSERT INTO orders DEFAULT VALUES RETURNING id".into(),
    ] {
        let e = ask(&sql).await.unwrap_err();
        assert_eq!(
            (e.code, reason(&e)),
            (ErrorCode::Forbidden, "read_only"),
            "{sql}: {e:?}"
        );
    }
    for (sql, words, at) in [
        ("SELECT nme FROM customers", "There is no column called nme.", json!(7)),
        ("SELECT 'é😀', nme FROM customers", "There is no column called nme.", json!(14)),
        ("SELECT * FROM custmers", "There is no table called custmers.", Value::Null),
        ("SELECT id FROM orders, customers", "More than one table here has a column called id. Write the table's name before it.", json!(7)),
        ("SELECT * FORM orders", "Mini did not expect \"FORM\" here.", json!(9)),
        ("SELECT (", "The query stops too early.", Value::Null),
        ("SELECT 1; SELECT 2", "Write one query at a time.", Value::Null),
        ("  ;", "Write a query that starts with SELECT.", Value::Null),
        ("SELECT ?", "Write the values into the query itself: Mini has nothing to put in place of ? or :name.", Value::Null),
    ] {
        let e = ask(sql).await.unwrap_err();
        assert_eq!((e.message.as_str(), reason(&e)), (words, "sql"), "{sql}");
        if !at.is_null() { assert_eq!(e.detail.unwrap()["at"], at, "{sql}") }
    }
    assert!(ask(&format!("SELECT '{}'", "x".repeat(guard::MAX_SQL)))
        .await
        .is_err());
    assert_eq!(f.files(), before);
}

/// The clock ends work inside one statement, and a value too large is refused where it is made.
#[test]
fn a_runaway_query_is_stopped() {
    let f = fx();
    let c = f.shop("shop.db");
    c.execute_batch("CREATE VIEW forever AS WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT x FROM n").unwrap();
    drop(c);
    let copies = Copies {
        dir: f.env.profile_dir().join("db-copies"),
        owner: "dev.db".into(),
    };
    let path = f.ws.join("shop.db");
    let began = Instant::now();
    let ask = |args: Value| {
        open::with(&path, &copies, Duration::from_millis(300), |look| {
            if args.get("sql").is_some() {
                read::query(look, &args)
            } else {
                read::rows(look, &args)
            }
        })
    };
    for args in [
        json!({ "sql": "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT count(*) FROM n" }),
        json!({ "sql": "SELECT count(*) FROM orders a, orders b, orders c, orders d, orders e, orders f, orders g, orders h, orders i, orders j, orders k, orders l, orders m, orders n, orders o, orders p, orders q, orders r, orders s" }),
        json!({ "table": "forever", "sort": { "column": "x" } }),
    ] {
        let e = ask(args).unwrap_err();
        assert_eq!((e.code, reason(&e)), (ErrorCode::Timeout, "too_slow"));
    }
    assert!(
        began.elapsed() < Duration::from_secs(5),
        "{:?}",
        began.elapsed()
    );
    // Endless, but only its first rows are asked for.
    assert_eq!(
        ask(json!({ "table": "forever", "limit": 3 })).unwrap()["rows"],
        json!([[1], [2], [3]])
    );
    let e = ask(json!({ "sql": "SELECT zeroblob(900000000)" })).unwrap_err();
    assert_eq!(
        e.message,
        "This query makes or reads a value that is too large."
    );
}

#[tokio::test]
async fn long_large_and_odd_values_keep_their_true_size() {
    let f = fx();
    let c = Connection::open(f.ws.join("odd.db")).unwrap();
    let png = [
        &[0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'][..],
        &[7; 100],
    ]
    .concat();
    c.execute_batch("CREATE TABLE t (id INTEGER PRIMARY KEY, a); CREATE TABLE rowid_taken (rowid TEXT, a); INSERT INTO rowid_taken VALUES ('x', 1)").unwrap();
    for (i, v) in [
        rusqlite::types::Value::Text("é".repeat(5_000)),
        png.clone().into(),
        vec![0u8; 9_000_000].into(),
        i64::MAX.into(),
        f64::INFINITY.into(),
    ]
    .into_iter()
    .enumerate()
    {
        c.execute(
            "INSERT INTO t VALUES (?1, ?2)",
            rusqlite::params![i as i64 + 1, v],
        )
        .unwrap();
    }
    c.execute_batch("INSERT INTO t VALUES (6, CAST(x'41ff42' AS TEXT))")
        .unwrap();
    drop(c);
    let r = f
        .call("dbRows", json!({ "path": "odd.db", "table": "t" }))
        .await
        .unwrap();
    let a = |i: usize| &r["rows"][i][1];
    assert_eq!(
        (
            a(0)["text"].as_str().unwrap().chars().count(),
            &a(0)["size"]
        ),
        (1_000, &json!(10_000))
    );
    assert_eq!(
        (&a(1)["type"], &a(1)["blob"]),
        (&json!("image/png"), &json!(108))
    );
    assert!(a(1)["data"].is_string());
    assert_eq!(*a(2), json!({ "blob": 9_000_000 }));
    assert_eq!(*a(3), json!({ "int": "9223372036854775807" }));
    assert_eq!(*a(4), json!({ "real": "Infinity" }));
    assert_eq!(*a(5), json!("A\u{fffd}B"));
    let whole = f
        .call(
            "dbCell",
            json!({ "path": "odd.db", "table": "t", "key": r["keys"][0], "column": "a" }),
        )
        .await
        .unwrap();
    assert_eq!(
        (
            whole["text"].as_str().unwrap().chars().count(),
            &whole["whole"]
        ),
        (5_000, &json!(true))
    );
    let part = f
        .call(
            "dbCell",
            json!({ "path": "odd.db", "table": "t", "key": r["keys"][2], "column": "a" }),
        )
        .await
        .unwrap();
    assert_eq!(
        (&part["size"], &part["whole"]),
        (&json!(9_000_000), &json!(false))
    );
    let gone = f
        .call(
            "dbCell",
            json!({ "path": "odd.db", "table": "t", "key": { "row": "99" }, "column": "a" }),
        )
        .await
        .unwrap_err();
    assert_eq!(reason(&gone), "no_row");
    assert_eq!(
        f.call(
            "dbRows",
            json!({ "path": "odd.db", "table": "ROWID_taken" })
        )
        .await
        .unwrap()["rows"],
        json!([["x", 1]])
    );
}

#[tokio::test]
async fn files_that_are_no_database_say_what_they_are() {
    let f = fx();
    std::fs::write(f.ws.join("notes.db"), "just some words").unwrap();
    std::fs::write(f.ws.join("empty.db"), "").unwrap();
    let secret: Vec<u8> = (0..8192u32)
        .flat_map(|i| <sha2::Sha256 as sha2::Digest>::digest(i.to_le_bytes())[..4].to_vec())
        .collect();
    std::fs::write(f.ws.join("locked.db"), secret).unwrap();
    let c = f.shop("torn.db");
    c.execute_batch("WITH RECURSIVE n(x) AS (SELECT 10 UNION ALL SELECT x + 1 FROM n WHERE x < 4000) INSERT INTO orders SELECT x, 1, x, 'filler text ' || x FROM n").unwrap();
    drop(c);
    let mut bytes = std::fs::read(f.ws.join("torn.db")).unwrap();
    let from = bytes.len() / 2;
    bytes[from..].fill(0x5a);
    std::fs::write(f.ws.join("torn.db"), bytes).unwrap();
    for (name, why) in [("notes.db", "not_a_database"), ("locked.db", "encrypted")] {
        assert_eq!(
            reason(
                &f.call("dbTables", json!({ "path": name }))
                    .await
                    .unwrap_err()
            ),
            why,
            "{name}"
        );
    }
    let v = f
        .call("dbTables", json!({ "path": "empty.db" }))
        .await
        .unwrap();
    assert_eq!(
        (
            &v["size"],
            v["tables"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|t| t["name"] != "sqlite_schema")
                .count()
        ),
        (&json!(0), 0)
    );
    // The part that can be read still is, and the rest says so.
    let v = f
        .call("dbTables", json!({ "path": "torn.db" }))
        .await
        .unwrap();
    let orders = v["tables"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "orders")
        .unwrap();
    assert!(
        orders["rows"].is_null() && orders["trouble"].as_str().unwrap().contains("damaged"),
        "{orders}"
    );
    assert_eq!(
        reason(
            &f.call(
                "dbRows",
                json!({ "path": "torn.db", "table": "orders", "limit": 500, "offset": 3000 })
            )
            .await
            .unwrap_err()
        ),
        "damaged"
    );
}

/// A program has the file open in WAL mode: its newest rows are only in the `-wal`.
#[tokio::test]
async fn a_live_wal_database_shows_its_newest_rows_and_is_left_alone() {
    let f = fx();
    let c = f.shop("app.db");
    c.query_row("PRAGMA journal_mode = WAL", [], |r| r.get::<_, String>(0))
        .unwrap();
    c.execute_batch(
        "PRAGMA wal_autocheckpoint = 0; INSERT INTO orders VALUES (4, 3, 5, 'only in the wal')",
    )
    .unwrap();
    let before = f.files();
    assert_eq!(
        before.iter().map(|(n, ..)| n.as_str()).collect::<Vec<_>>(),
        ["app.db", "app.db-shm", "app.db-wal"]
    );
    let r = f
        .call(
            "dbRows",
            json!({ "path": "app.db", "table": "orders", "offset": 3 }),
        )
        .await
        .unwrap();
    assert_eq!(r["rows"], json!([[4, 3, 5.0, "only in the wal"]]));
    assert_eq!(
        f.call("dbTables", json!({ "path": "app.db" }))
            .await
            .unwrap()["wal"],
        true
    );
    assert_eq!(
        f.files(),
        before,
        "the file, its -wal and its -shm are as they were"
    );
    // A transaction the program has not finished is not shown, and does not wait for Mini either.
    c.execute_batch("BEGIN IMMEDIATE; INSERT INTO orders VALUES (5, 3, 5, 'not yet')")
        .unwrap();
    let count = || async {
        f.call(
            "dbRows",
            json!({ "path": "app.db", "table": "orders", "limit": 0, "count": true }),
        )
        .await
        .unwrap()["total"]
            .clone()
    };
    assert_eq!(count().await, 4);
    c.execute_batch("COMMIT").unwrap();
    assert_eq!(count().await, 5);
    c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| {
        r.get::<_, i64>(0)
    })
    .unwrap();
    assert_eq!(count().await, 5);
    #[cfg(unix)]
    assert_eq!(
        std::fs::read_dir(f.env.profile_dir().join("db-copies"))
            .unwrap()
            .count(),
        0,
        "copies have no name on the disk"
    );
}

/// A transaction half written in the older mode: the `-journal` says how to undo it.
#[tokio::test]
async fn a_transaction_in_the_middle_of_being_written_is_read_as_before_it() {
    let f = fx();
    let c = f.shop("app.db");
    // A cache this small spills changed pages into the file long before the commit.
    c.execute_batch("PRAGMA cache_size = 2; BEGIN IMMEDIATE; WITH RECURSIVE n(x) AS (SELECT 10 UNION ALL SELECT x + 1 FROM n WHERE x < 3000) INSERT INTO orders SELECT x, 1, x, 'filler text ' || x FROM n; UPDATE customers SET name = 'changed'").unwrap();
    assert!(f.ws.join("app.db-journal").metadata().unwrap().len() > 512);
    let before = f.files();
    let r = f
        .call(
            "dbRows",
            json!({ "path": "app.db", "table": "customers", "limit": 1 }),
        )
        .await
        .unwrap();
    assert_eq!(r["rows"], json!([[1, "Asha", "Chennai"]]));
    assert_eq!(f.files(), before);
    c.execute_batch("COMMIT").unwrap();
    let r = f
        .call(
            "dbRows",
            json!({ "path": "app.db", "table": "customers", "limit": 1 }),
        )
        .await
        .unwrap();
    assert_eq!(r["rows"], json!([[1, "changed", "Chennai"]]));
}

/// A second connection writes without a pause, one row to each of two tables in every transaction. Whatever moment Mini
/// catches, the two agree; and the writer is never told that the database is locked.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_answer_is_one_moment_of_a_database_that_is_being_written() {
    for mode in ["WAL", "DELETE"] {
        let f = fx();
        let c = Connection::open(f.ws.join("busy.db")).unwrap();
        c.query_row(&format!("PRAGMA journal_mode = {mode}"), [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap();
        c.execute_batch("PRAGMA wal_autocheckpoint = 20; PRAGMA synchronous = OFF; CREATE TABLE a (id INTEGER PRIMARY KEY, t); CREATE TABLE b (id INTEGER PRIMARY KEY, t)").unwrap();
        c.busy_timeout(Duration::ZERO).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let done = stop.clone();
        let writer = std::thread::spawn(move || {
            let mut n = 0;
            while !done.load(Ordering::Relaxed) {
                n += 1;
                c.execute_batch(&format!("BEGIN; INSERT INTO a (t) VALUES ('{n} filler filler filler'); INSERT INTO b (t) VALUES ('{n} filler filler'); COMMIT")).expect("the writer was held up");
                // As a program with a person at it: moments between the changes, though short ones.
                std::thread::sleep(Duration::from_millis(if n % 10 == 0 { 25 } else { 1 }));
            }
            n
        });
        let (mut seen, mut answers) = (std::collections::BTreeSet::new(), 0);
        let end = Instant::now() + Duration::from_secs(2);
        while Instant::now() < end {
            match f.call("dbQuery", json!({ "path": "busy.db", "sql": "SELECT (SELECT count(*) FROM a), (SELECT count(*) FROM b), (SELECT max(id) FROM a), (SELECT count(*) FROM a WHERE t LIKE '%filler%')" })).await {
                Ok(v) => {
                    let r: Vec<i64> = v["rows"][0].as_array().unwrap().iter().map(|n| n.as_i64().unwrap_or(0)).collect();
                    assert!(r.iter().all(|n| *n == r[0]), "{mode}: {r:?}");
                    seen.insert(r[0]);
                    answers += 1;
                }
                Err(e) => assert_eq!(reason(&e), "busy", "{mode}: {e:?}"),
            }
        }
        stop.store(true, Ordering::Relaxed);
        let n = writer.join().unwrap();
        assert!(
            answers > 5 && seen.len() > 3,
            "{mode}: {answers} answers, {} states of {n}",
            seen.len()
        );
    }
}

/// A `-wal` that is a link is not read: it could name a file outside the folder.
#[cfg(unix)]
#[tokio::test]
async fn a_link_beside_the_database_is_not_followed() {
    let f = fx();
    let c = f.shop("app.db");
    c.query_row("PRAGMA journal_mode = WAL", [], |r| r.get::<_, String>(0))
        .unwrap();
    c.execute_batch("INSERT INTO orders VALUES (4, 3, 5, 'from the wal')")
        .unwrap();
    std::fs::copy(f.ws.join("app.db-wal"), f.outside.join("wal")).unwrap();
    std::fs::copy(f.ws.join("app.db"), f.ws.join("copy.db")).unwrap();
    std::os::unix::fs::symlink(f.outside.join("wal"), f.ws.join("copy.db-wal")).unwrap();
    let v = f
        .call("dbTables", json!({ "path": "copy.db" }))
        .await
        .unwrap();
    assert_eq!(v["wal"], false);
}

#[tokio::test]
async fn says_what_changed_between_a_mark_and_now() {
    let f = fx();
    let c = f.shop("app.db");
    c.query_row("PRAGMA journal_mode = WAL", [], |r| r.get::<_, String>(0))
        .unwrap();
    c.execute_batch(&format!("CREATE TABLE logs (line TEXT); INSERT INTO logs VALUES ('one'), ('two'); CREATE TABLE users (email TEXT PRIMARY KEY COLLATE NOCASE, name TEXT, bio TEXT);
        INSERT INTO users VALUES ('b@example.com', 'Bo', '{0}same'), ('A@example.com', 'Asha', ''), ('c@example.com', 'Chen', '')", "long ".repeat(200))).unwrap();
    let mark = f.call("dbMark", json!({ "path": "app.db" })).await.unwrap();
    let ask = || async {
        f.call(
            "dbChanges",
            json!({ "path": "app.db", "markId": mark["markId"] }),
        )
        .await
        .unwrap()
    };
    assert_eq!(ask().await["tables"], json!([]));

    c.execute_batch("UPDATE orders SET total = 10, note = 'gift' WHERE id = 1; DELETE FROM orders WHERE id = 2; INSERT INTO orders VALUES (9, 3, 1, 'new');
        UPDATE users SET bio = replace(bio, 'same', 'other') WHERE email = 'b@example.com'; REPLACE INTO users VALUES ('c@example.com', 'Chen', '');
        CREATE TABLE carts (id INTEGER PRIMARY KEY); INSERT INTO carts VALUES (1); INSERT INTO logs VALUES ('three'); DROP TABLE prices; ALTER TABLE customers ADD COLUMN phone TEXT").unwrap();
    let v = ask().await;
    let t = |name: &str| {
        v["tables"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == name)
            .unwrap_or_else(|| panic!("{name}: {v}"))
            .clone()
    };
    let orders = t("orders");
    assert_eq!(
        (
            &orders["status"],
            &orders["added"],
            &orders["changed"],
            &orders["removed"],
            &orders["before"],
            &orders["after"]
        ),
        (
            &json!("changed"),
            &json!(1),
            &json!(1),
            &json!(1),
            &json!(3),
            &json!(3)
        )
    );
    assert_eq!(
        orders["rows"],
        json!([
            { "change": "changed", "key": { "row": "1" }, "before": [1, 1, 9.5, "gift"], "after": [1, 1, 10.0, "gift"], "cells": [2] },
            { "change": "removed", "key": { "row": "2" }, "before": [2, 1, 80.0, null] },
            { "change": "added", "key": { "row": "9" }, "after": [9, 3, 1.0, "new"] },
        ])
    );
    // Told apart by the key the program chose: the row that was replaced by the same one has a new row number and no change.
    let users = t("users");
    assert_eq!(
        (
            &users["added"],
            &users["changed"],
            &users["removed"],
            &users["by"]
        ),
        (&json!(0), &json!(1), &json!(0), &json!("key"))
    );
    let cell = |side: &str| {
        users["rows"][0][side][2]["text"]
            .as_str()
            .unwrap()
            .to_string()
    };
    assert!(
        cell("before").ends_with("same") && cell("after").ends_with("other"),
        "cut to where they differ: {users}"
    );
    assert_eq!(
        (&t("carts")["status"], &t("carts")["added"]),
        (&json!("new"), &json!(1))
    );
    assert_eq!(
        (&t("prices")["status"], &t("prices")["removed"]),
        (&json!("gone"), &json!(2))
    );
    assert_eq!(
        (&t("logs")["by"], &t("logs")["added"]),
        (&json!("rowNumber"), &json!(1))
    );
    assert_eq!(
        (&t("customers")["columnsAdded"], &t("customers")["changed"]),
        (&json!(["phone"]), &json!(0))
    );
    assert_eq!(v["same"], json!([]));

    // A mark is the app's own, for the file it was made of, until it is given back.
    let other = call_cap(
        &f.env,
        &FsCap,
        Some("dev.other"),
        "local:ws_1",
        "dbChanges",
        json!({ "path": "app.db", "markId": mark["markId"] }),
        json!({}),
    )
    .await
    .unwrap_err();
    assert_eq!(reason(&other), "no_mark");
    assert_eq!(
        f.call("dbUnmark", json!({ "markId": mark["markId"] }))
            .await
            .unwrap()["forgotten"],
        true
    );
    assert_eq!(
        reason(
            &f.call(
                "dbChanges",
                json!({ "path": "app.db", "markId": mark["markId"] })
            )
            .await
            .unwrap_err()
        ),
        "no_mark"
    );
}

#[tokio::test]
async fn names_with_anything_in_them_are_only_names() {
    let f = fx();
    let c = Connection::open(f.ws.join("odd?name#1 %41.db")).unwrap();
    c.execute_batch("CREATE TABLE \"a\"\"; DROP TABLE x; --\" (\"b\"\"c\" TEXT, \"select\" INT); INSERT INTO \"a\"\"; DROP TABLE x; --\" VALUES ('it''s', 1)").unwrap();
    drop(c);
    let table = "a\"; DROP TABLE x; --";
    let r = f.call("dbRows", json!({ "path": "odd?name#1 %41.db", "table": table, "sort": { "column": "b\"c" }, "where": [{ "column": "b\"c", "is": "equals", "value": "it's" }], "count": true })).await.unwrap();
    assert_eq!(
        (&r["rows"], &r["total"]),
        (&json!([["it's", 1]]), &json!(1))
    );
    for bad in ["b\" OR 1=1 --", "missing"] {
        let e = f
            .call(
                "dbRows",
                json!({ "path": "odd?name#1 %41.db", "table": table, "sort": { "column": bad } }),
            )
            .await
            .unwrap_err();
        assert_eq!(reason(&e), "no_column");
    }
    assert_eq!(f.files().len(), 1);
}
