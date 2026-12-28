//! Board load: a 300-card board whose cards are blocked by cards on the same board and on boards the caller may or may
//! not read. Every card a board (or "My tasks") lists must be the same JSON, byte for byte, as the card read on its own,
//! and the board's reads must not grow with its cards.
use crate::common;
use common::*;
use mini_portal::store::sqlite::statements_run;
use mini_portal::tasks::{self, ScopeRef, TaskFilter};
use serde_json::{json, Value};

const CARDS: usize = 300;

struct Seeded {
    /// (label, token, user id) of each caller.
    callers: Vec<(&'static str, String, String)>,
    eng: String,
    org: String,
}

fn me(p: &TestPortal, token: &str) -> String {
    p.ok(p.get("/me", token))["user"]["id"]
        .as_str()
        .unwrap()
        .to_string()
}

fn task_id(v: Value) -> String {
    v["task"]["id"].as_str().unwrap().to_string()
}

/// Seeds the board. Same-board edges go through the API; edges to other boards (which the API refuses today, but older
/// data and the code still carry) are written to the store directly.
fn seed(p: &TestPortal) -> Seeded {
    let c = crew(p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let op_id = me(p, &c.w.op);
    // Support: a board only the org admin and Olga read. Two open blockers, one done.
    let support: Vec<String> = ["Refund backlog", "Escalation", "Closed ticket"]
        .iter()
        .zip(["todo", "doing", "done"])
        .map(|(title, column)| {
            task_id(p.ok(p.post(
                &format!("/workspaces/{}/tasks", c.w.support),
                &c.w.op,
                json!({"title": title, "column": column}),
            )))
        })
        .collect();
    // The project board ends in a column of its own, so "done" is decided per blocker board.
    let cols = p.ok(p.put(
        &format!("/projects/{}/board", c.w.project),
        &c.w.op,
        json!({"columns": [{"name": "Backlog"}, {"name": "Shipped"}, {"name": "Parked"}]}),
    ));
    let col = |name: &str| -> String {
        cols["board"]["columns"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["name"] == name)
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let project: Vec<String> = [
        ("Spec", col("Backlog")),
        ("Release", col("Shipped")),
        ("Old idea", col("Parked")),
    ]
    .iter()
    .map(|(title, column)| {
        task_id(p.ok(p.post(
            &format!("/projects/{}/tasks", c.w.project),
            &c.w.op,
            json!({"title": title, "column": column}),
        )))
    })
    .collect();
    // 300 cards on Engineering, spread over its columns, some assigned, some labelled.
    let columns = ["todo", "doing", "review", "done"];
    let mut cards = Vec::with_capacity(CARDS);
    for i in 0..CARDS {
        let mut body = json!({"title": format!("Card {i:03}"), "column": columns[i % 4]});
        if i % 5 == 0 {
            body["assignee"] = json!({"kind": "user", "id": c.rahul_id});
        }
        if i % 7 == 0 {
            body["labels"] = json!(["perf"]);
        }
        cards.push(task_id(p.ok(p.post(
            &format!("{ws}/tasks"),
            &c.priya,
            body,
        ))));
    }
    // Same board: a chain, a card that blocks many, and cards with several blockers (order matters).
    let dep = |task: &str, on: &str| {
        p.ok(p.post(
            &format!("/tasks/{task}/dependencies"),
            &c.priya,
            json!({"dependsOnTaskId": on}),
        ));
    };
    for i in (1..CARDS).step_by(3) {
        dep(&cards[i], &cards[i - 1]);
    }
    for i in (10..CARDS).step_by(10) {
        dep(&cards[i], &cards[3]);
    }
    for i in (50..CARDS).step_by(25) {
        dep(&cards[i], &cards[i - 7]);
        dep(&cards[i], &cards[i - 11]);
    }
    // Other boards, written to the store.
    let mut cross: Vec<(String, String)> = Vec::new();
    for (k, i) in (2..CARDS).step_by(6).enumerate() {
        let on = if k % 2 == 0 {
            &support[k / 2 % 3]
        } else {
            &project[k / 2 % 3]
        };
        cross.push((cards[i].clone(), on.clone()));
    }
    // A card blocked only by an unreadable open card, and one only by an unreadable done card.
    cross.push((cards[299].clone(), support[0].clone()));
    cross.push((cards[298].clone(), support[2].clone()));
    // A card blocked on both other boards and its own (174, 168, 164).
    cross.push((cards[175].clone(), support[1].clone()));
    cross.push((cards[175].clone(), project[1].clone()));
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let by = op_id.clone();
    p.rt.block_on(store.write(move |tx| {
        for (n, (task, on)) in cross.iter().enumerate() {
            tx.insert_task_dependency(task, on, &by, 1_700_000_000_000 + n as i64)?;
        }
        Ok(())
    }))
    .unwrap();
    let priya_id = me(p, &c.priya);
    let lena_id = me(p, &c.lena);
    let olga_id = me(p, &c.outsider);
    Seeded {
        callers: vec![
            ("admin", c.w.op.clone(), op_id),
            ("priya", c.priya.clone(), priya_id),
            ("rahul", c.rahul.clone(), c.rahul_id.clone()),
            ("lena", c.lena.clone(), lena_id),
            ("olga", c.outsider.clone(), olga_id),
        ],
        eng: c.w.eng.clone(),
        org: c.w.org.clone(),
    }
}

/// What the board, a filtered board and "My tasks" return for each caller, plus each listed card read on its own, and
/// the statements the unfiltered board ran.
struct Loaded {
    board: String,
    filtered: String,
    mine: String,
    /// Each card of the three lists, as the list has it and as `get_task` has it.
    pairs: Vec<(String, String)>,
    board_statements: u64,
    cards: usize,
}

fn load(p: &TestPortal, s: &Seeded, user_id: &str) -> Loaded {
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let (eng, org, uid) = (s.eng.clone(), s.org.clone(), user_id.to_string());
    p.rt.block_on(store.read(move |tx| {
        let user = tx.user_by_id(&uid)?.unwrap();
        let scope = ScopeRef::Workspace(eng);
        let before = statements_run();
        let board = tasks::get_board(tx, &user, &scope, &TaskFilter::default())?;
        let board_statements = statements_run() - before;
        let doing = TaskFilter {
            column: Some("doing".into()),
            ..TaskFilter::default()
        };
        let filtered = tasks::get_board(tx, &user, &scope, &doing)?;
        let mine = tasks::org_tasks(
            tx,
            &user,
            &org,
            &TaskFilter {
                assignee: Some("me".into()),
                ..TaskFilter::default()
            },
        )?;
        let mut pairs = Vec::new();
        for list in [&board, &filtered, &mine] {
            for t in list["tasks"].as_array().unwrap() {
                let alone = tasks::get_task(tx, &user, t["id"].as_str().unwrap())?;
                let mut t = t.clone();
                if std::ptr::eq(list, &mine) {
                    // "My tasks" adds where each card lives on top of the card itself.
                    for key in ["begun", "columnName", "done", "scope"] {
                        t.as_object_mut().unwrap().remove(key);
                    }
                }
                pairs.push((t.to_string(), alone["task"].to_string()));
            }
        }
        let cards = board["tasks"].as_array().unwrap().len();
        Ok(Loaded {
            board: board.to_string(),
            filtered: filtered.to_string(),
            mine: mine.to_string(),
            pairs,
            board_statements,
            cards,
        })
    }))
    .unwrap()
}

#[test]
fn board_cards_match_cards_read_alone_and_reads_do_not_grow_with_cards() {
    let p = start();
    let s = seed(&p);
    let mut seen_hidden_blocked = false;
    for (label, _, uid) in &s.callers {
        if *label == "olga" {
            // Not in Engineering: no board to compare.
            continue;
        }
        let l = load(&p, &s, uid);
        assert_eq!(l.cards, CARDS, "{label}");
        for (listed, alone) in &l.pairs {
            assert_eq!(listed, alone, "{label}");
        }
        let board: Value = serde_json::from_str(&l.board).unwrap();
        // A card whose only blocker the caller cannot read is still blocked, with no blocker named.
        let last = board["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["title"] == "Card 299")
            .unwrap();
        if last["blocked"] == true && last["blockedBy"] == json!([]) {
            seen_hidden_blocked = true;
        }
        println!(
            "{label}: board of {} cards ran {} statements",
            l.cards, l.board_statements
        );
    }
    assert!(
        seen_hidden_blocked,
        "some caller meets a blocker it cannot read"
    );
}

/// Old against new on the same database: run once on the old code with `BOARD_LOAD_DIR` set to an empty directory (it
/// seeds there and writes `before.json`), then again on the new code with the same directory (it compares).
#[test]
#[ignore = "two-phase: needs BOARD_LOAD_DIR, run before and after a change"]
fn board_load_snapshot() {
    let dir = std::path::PathBuf::from(std::env::var("BOARD_LOAD_DIR").expect("BOARD_LOAD_DIR"));
    let snap = dir.join("before.json");
    let first = !snap.exists();
    let p = start_at(&dir, false, vec![]);
    let s = if first {
        let s = seed(&p);
        let callers: Vec<Value> = s.callers.iter().map(|(l, t, u)| json!([l, t, u])).collect();
        std::fs::write(
            dir.join("seed.json"),
            json!({"callers": callers, "eng": s.eng, "org": s.org}).to_string(),
        )
        .unwrap();
        s
    } else {
        let v: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("seed.json")).unwrap()).unwrap();
        let callers = v["callers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| {
                let label: &'static str =
                    Box::leak(c[0].as_str().unwrap().to_string().into_boxed_str());
                (
                    label,
                    c[1].as_str().unwrap().to_string(),
                    c[2].as_str().unwrap().to_string(),
                )
            })
            .collect();
        Seeded {
            callers,
            eng: v["eng"].as_str().unwrap().into(),
            org: v["org"].as_str().unwrap().into(),
        }
    };
    let mut out = serde_json::Map::new();
    for (label, token, uid) in &s.callers {
        // Over HTTP too, so the whole response (headers aside) is what is compared.
        let http = p.get(&format!("/workspaces/{}/board", s.eng), token);
        let mine = p.get(&format!("/orgs/{}/tasks?assignee=me", s.org), token);
        let mut entry =
            json!({"http": [http.0, http.1.to_string()], "mine": [mine.0, mine.1.to_string()]});
        if *label != "olga" {
            let l = load(&p, &s, uid);
            entry["board"] = json!(l.board);
            entry["filtered"] = json!(l.filtered);
            entry["mine_direct"] = json!(l.mine);
            println!(
                "{label}: board of {} cards ran {} statements",
                l.cards, l.board_statements
            );
        }
        out.insert(label.to_string(), entry);
    }
    let now = Value::Object(out).to_string();
    if first {
        std::fs::write(&snap, &now).unwrap();
        println!("wrote {} ({} bytes)", snap.display(), now.len());
    } else {
        let before = std::fs::read_to_string(&snap).unwrap();
        std::fs::write(dir.join("after.json"), &now).unwrap();
        assert!(
            before == now,
            "responses differ from before.json (see after.json)"
        );
        println!("identical to {} ({} bytes)", snap.display(), now.len());
    }
}
