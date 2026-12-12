//! Measurements for the portal performance work (audit wave 1): database reads per message fan-out and cache
//! flushes over a scripted mix. The heavy ones are `#[ignore]`d; run them with
//! `cargo test -p mini-portal --lib perf_bench -- --ignored --nocapture`. The others check that the cheaper message
//! delivery still reaches exactly the people it did.

use crate::events::{self, MessageDraft};
use crate::federation::FedCtx;
use crate::model::*;
use crate::service::{self, messages};
use crate::store::{sqlite::SqliteBackend, Store};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub(crate) struct World {
    pub store: Store,
    pub users: Vec<User>,
    pub tokens: Vec<String>,
    pub conv: String,
    pub path: std::path::PathBuf,
    _dir: tempfile::TempDir,
}

fn user(i: usize) -> User {
    User {
        id: format!("u{i}"),
        email: format!("u{i}@acme.test"),
        name: format!("U{i}"),
        is_operator: false,
        created_at: 1,
    }
}

/// An org `o` (slug `acme`) of `people` members, `u0` its owner; a channel of the first `in_channel` of them;
/// one session token each.
pub(crate) async fn world(people: usize, in_channel: usize) -> World {
    world_of(people, in_channel, "channel").await
}

/// [`world`] with a conversation of `kind` (`channel`: members read all of it; `mail`: from when they were added).
pub(crate) async fn world_of(people: usize, in_channel: usize, kind: &'static str) -> World {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("portal.db");
    let store = Store::new(Arc::new(SqliteBackend::open(&path, 4).unwrap()));
    let users: Vec<User> = (0..people).map(user).collect();
    let tokens: Vec<String> = (0..people).map(|i| format!("token-{i}")).collect();
    let (us, ts) = (users.clone(), tokens.clone());
    let conv = store
        .write(move |tx| {
            for u in &us {
                tx.insert_user(u, "x")?;
            }
            tx.insert_org(&Org {
                id: "o".into(),
                slug: "acme".into(),
                name: "Acme".into(),
                logo_svg: None,
                color: None,
                created_at: 1,
                created_by: "u0".into(),
                shared_bots: None,
            })?;
            for (i, (u, t)) in us.iter().zip(&ts).enumerate() {
                tx.upsert_org_member(&OrgMember {
                    org_id: "o".into(),
                    user_id: u.id.clone(),
                    role: if i == 0 {
                        OrgRole::Owner
                    } else {
                        OrgRole::Member
                    },
                    status: MemberStatus::Active,
                    joined_at: 1,
                    offboard_at: None,
                    transfer_to: None,
                    title: None,
                    manager_user_id: None,
                })?;
                let now = mini_contract::now_ms();
                let row = TokenRow {
                    id: format!("tok{i}"),
                    user_id: u.id.clone(),
                    device_id: None,
                    kind: TokenKind::Session,
                    created_at: now,
                    expires_at: now + 86_400_000,
                    last_used_at: now,
                };
                tx.insert_token(&row, &service::hash_token(t))?;
            }
            let members: Vec<Value> = us
                .iter()
                .take(in_channel)
                .skip(1)
                .map(|u| json!(format!("user:{}", u.id)))
                .collect();
            let input = serde_json::from_value(
                json!({"kind": kind, "title": "general", "members": members}),
            )
            .unwrap();
            let v = messages::create(tx, &us[0], "acme", input, &FedCtx::off())?;
            Ok(v["conversation"]["id"]
                .as_str()
                .or(v["id"].as_str())
                .unwrap()
                .to_string())
        })
        .await
        .unwrap();
    World {
        store,
        users,
        tokens,
        conv,
        path,
        _dir: dir,
    }
}

/// Sends `body` as `from` the way `POST …/messages` does, publishing its event after the commit.
pub(crate) async fn send(w: &World, from: usize, body: &str) {
    let (u, conv) = (w.users[from].clone(), w.conv.clone());
    let input: messages::MessageIn = serde_json::from_value(json!({"body": body})).unwrap();
    w.store
        .write_after_commit(
            move |tx| messages::send(tx, &u, "acme", &conv, input, &FedCtx::off()),
            move |hub, (_, event): (Value, Option<MessageDraft>)| {
                if let Some(event) = event {
                    hub.publish_message_created(event);
                }
            },
        )
        .await
        .unwrap();
}

/// Opens one event stream per user; returns the per-user count of `message.created` frames received.
pub(crate) fn open_streams(w: &World, rt: &tokio::runtime::Runtime) -> Vec<Arc<AtomicUsize>> {
    let mut counts = Vec::new();
    for (u, t) in w.users.iter().zip(&w.tokens) {
        let n = Arc::new(AtomicUsize::new(0));
        counts.push(n.clone());
        let s = events::stream(w.store.clone(), u.clone(), "o".into(), t.clone(), None);
        rt.spawn(async move {
            let mut s = Box::pin(s.await);
            while let Some(Ok(frame)) = s.next().await {
                if frame.starts_with(b"event: message.created") {
                    n.fetch_add(1, Ordering::SeqCst);
                }
            }
        });
    }
    counts
}

pub(crate) fn wait_for(counts: &[Arc<AtomicUsize>], want: impl Fn(usize) -> usize) {
    let deadline = Instant::now() + Duration::from_secs(20);
    while counts
        .iter()
        .enumerate()
        .any(|(i, c)| c.load(Ordering::SeqCst) < want(i))
    {
        assert!(
            Instant::now() < deadline,
            "streams did not receive the messages: {:?}",
            counts
                .iter()
                .map(|c| c.load(Ordering::SeqCst))
                .collect::<Vec<_>>()
        );
        std::thread::sleep(Duration::from_millis(5));
    }
    // Anything still in flight (a frame that should not arrive) gets the chance to.
    std::thread::sleep(Duration::from_millis(100));
}

pub(crate) fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
        .unwrap()
}

/// 50 streams, a channel of 20 members: database reads per published message once the streams are warm.
#[test]
#[ignore]
fn bench_message_fan_out_reads() {
    let rt = rt();
    let w = rt.block_on(world(50, 20));
    let counts = open_streams(&w, &rt);
    std::thread::sleep(Duration::from_millis(200));
    rt.block_on(send(&w, 0, "warm-up"));
    wait_for(&counts, |i| usize::from(i < 20));
    let (n, before) = (20, w.store.read_count());
    for k in 0..n {
        rt.block_on(send(&w, k % 20, &format!("message {k}")));
    }
    wait_for(&counts, |i| if i < 20 { 1 + n } else { 0 });
    let reads = w.store.read_count() - before;
    for (i, c) in counts.iter().enumerate().skip(20) {
        assert_eq!(c.load(Ordering::SeqCst), 0, "u{i} is not in the channel");
    }
    println!(
        "BENCH fan-out: 50 streams x 20 members, {n} messages: {reads} reads ({:.1} per message)",
        reads as f64 / n as f64
    );
}

/// Cache flushes (`perm_version` / `auth_version` bumps) over 1000 messages, 100 read receipts and 10 logins.
#[test]
#[ignore]
fn bench_cache_flushes_over_a_message_mix() {
    let rt = rt();
    let w = rt.block_on(world(10, 10));
    let (p0, a0) = (w.store.perm_version(), w.store.auth_version());
    for k in 0..1000 {
        rt.block_on(send(&w, k % 10, &format!("message {k}")));
        if k % 10 == 9 {
            let (u, conv) = (w.users[(k / 10) % 10].clone(), w.conv.clone());
            rt.block_on(w.store.write(move |tx| {
                messages::mark_read(tx, &u, "acme", &conv, Default::default(), &FedCtx::off())
            }))
            .unwrap();
        }
        if k % 100 == 99 {
            let u = w.users[(k / 100) % 10].clone();
            rt.block_on(
                w.store
                    .write(move |tx| service::create_session(tx, &u, None)),
            )
            .unwrap();
        }
    }
    let (p, a) = (w.store.perm_version() - p0, w.store.auth_version() - a0);
    println!(
        "BENCH cache flushes: 1000 messages + 100 read receipts + 10 logins: perm {p}, auth {a}"
    );
}

/// Copies the org's tasks (4 templates, one per workspace) to `tasks` rows, every 10th assigned to `user:u0`, and spreads
/// `comments` comments over them.
pub(crate) async fn many_tasks(w: &World, tasks: usize, comments: usize) {
    let u0 = w.users[0].clone();
    w.store
        .write(move |tx| {
            for k in 0..4 {
                let ws = crate::service::orgs::create_workspace(
                    tx,
                    &u0,
                    "acme",
                    &format!("Team {k}"),
                    None,
                )?;
                let input: crate::tasks::TaskIn =
                    serde_json::from_value(json!({"title": format!("template {k}")})).unwrap();
                let t = crate::tasks::create_task(
                    tx,
                    &u0,
                    &crate::tasks::ScopeRef::Workspace(ws.id),
                    input,
                )?;
                let c: crate::tasks::CommentIn =
                    serde_json::from_value(json!({"body": "first"})).unwrap();
                crate::tasks::add_comment(tx, &u0, t["task"]["id"].as_str().unwrap(), c)?;
            }
            Ok(())
        })
        .await
        .unwrap();
    let c = rusqlite::Connection::open(&w.path).unwrap();
    c.busy_timeout(Duration::from_secs(30)).unwrap();
    let cols = |table: &str| -> Vec<String> {
        let mut st = c.prepare(&format!("PRAGMA table_info({table})")).unwrap();
        st.query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    let task_cols = cols("tasks");
    let pick = |col: &str| -> String {
        match col {
            "id" => "'tsk_b' || n.i".into(),
            "title" => "'Task ' || n.i".into(),
            "position" => "n.i".into(),
            "created_at" => "t.created_at + n.i".into(),
            "assignee" => "CASE WHEN n.i % 10 = 0 THEN 'user:u0' ELSE t.assignee END".into(),
            other => format!("t.{other}"),
        }
    };
    let sel: Vec<String> = task_cols.iter().map(|c| pick(c)).collect();
    c.execute_batch(&format!(
        "CREATE TEMP TABLE tmpl AS SELECT row_number() OVER (ORDER BY id) - 1 AS k, id FROM tasks;
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {tasks})
         INSERT INTO tasks({}) SELECT {} FROM n JOIN tmpl ON tmpl.k = n.i % 4 JOIN tasks t ON t.id = tmpl.id;",
        task_cols.join(", "),
        sel.join(", ")
    ))
    .unwrap();
    let comment_cols = cols("task_comments");
    let sel: Vec<String> = comment_cols
        .iter()
        .map(|col| match col.as_str() {
            "id" => "'cmt_b' || n.i".into(),
            "task_id" => format!("'tsk_b' || (1 + n.i % {tasks})"),
            "created_at" => "c.created_at + n.i".into(),
            other => format!("c.{other}"),
        })
        .collect();
    c.execute_batch(&format!(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {comments})
         INSERT INTO task_comments({}) SELECT {} FROM n JOIN (SELECT * FROM task_comments LIMIT 1) c;",
        comment_cols.join(", "),
        sel.join(", ")
    ))
    .unwrap();
}

pub(crate) async fn my_tasks(w: &World, who: usize, query: Value) -> Value {
    let (u, store) = (w.users[who].clone(), w.store.clone());
    let f: crate::tasks::TaskFilter = serde_json::from_value(query).unwrap();
    store
        .read(move |tx| crate::tasks::org_tasks(tx, &u, "acme", &f))
        .await
        .unwrap()
}

/// "My tasks" over 20k tasks and 100k comments: median latency of the assignee=me view and of the whole org.
#[test]
#[ignore]
fn bench_my_tasks_latency() {
    let rt = rt();
    let w = rt.block_on(world(10, 1));
    rt.block_on(many_tasks(&w, 20_000, 100_000));
    for (label, q) in [
        ("assignee=me", json!({"assignee": "me"})),
        ("whole org", json!({})),
        (
            "assignee=me limit=50",
            json!({"assignee": "me", "limit": 50}),
        ),
    ] {
        let mut times = Vec::new();
        let mut n = 0;
        for _ in 0..7 {
            let t0 = Instant::now();
            let v = rt.block_on(my_tasks(&w, 0, q.clone()));
            times.push(t0.elapsed());
            n = v["tasks"].as_array().map_or(0, Vec::len);
        }
        times.sort();
        println!(
            "BENCH my tasks ({label}): {n} tasks, median {:?}, min {:?}",
            times[3], times[0]
        );
    }
}

async fn change_members(w: &World, add: &[usize], remove: &[usize]) {
    let (u0, conv) = (w.users[0].clone(), w.conv.clone());
    let addr = |v: &[usize]| {
        v.iter()
            .map(|i| json!(format!("user:u{i}")))
            .collect::<Vec<_>>()
    };
    let input: messages::MembersIn =
        serde_json::from_value(json!({"add": addr(add), "remove": addr(remove)})).unwrap();
    w.store
        .write(move |tx| messages::members(tx, &u0, "acme", &conv, input, &FedCtx::off()))
        .await
        .unwrap();
}

/// Live message events reach the conversation's members only, a member added to mail later only from the messages
/// after they joined (even when an earlier message's event arrives after the join), and a removed member nothing more.
#[test]
fn message_events_reach_exactly_the_readers() {
    let rt = rt();
    let w = rt.block_on(world_of(6, 3, "mail"));
    let counts = open_streams(&w, &rt);
    std::thread::sleep(Duration::from_millis(200));
    let got = || {
        counts
            .iter()
            .map(|c| c.load(Ordering::SeqCst))
            .collect::<Vec<_>>()
    };

    rt.block_on(send(&w, 0, "one"));
    wait_for(&counts, |i| usize::from(i < 3));
    assert_eq!(got(), [1, 1, 1, 0, 0, 0], "non-members receive nothing");

    // u3 joins after message 1 (the join may post its own notice message); message 1's event published again now (a
    // late or re-sent event) is not theirs.
    rt.block_on(change_members(&w, &[3], &[]));
    std::thread::sleep(Duration::from_millis(300));
    let base = got();
    let plus = |d: [usize; 6]| -> Vec<usize> { base.iter().zip(d).map(|(b, d)| b + d).collect() };
    let (org, conv) = ("o".to_string(), w.conv.clone());
    w.store.events().publish_message_created(MessageDraft {
        org_id: org,
        actor_id: "u0".into(),
        conversation_id: conv,
        seq: 1,
        workspace_id: None,
        project_id: None,
        data: json!({}),
    });
    let want = plus([1, 1, 1, 0, 0, 0]);
    wait_for(&counts, |i| want[i]);
    assert_eq!(
        got(),
        want,
        "a later member does not get an earlier message"
    );

    rt.block_on(send(&w, 1, "two"));
    let want = plus([2, 2, 2, 1, 0, 0]);
    wait_for(&counts, |i| want[i]);
    assert_eq!(
        got(),
        want,
        "a later member gets the messages after they joined"
    );

    rt.block_on(change_members(&w, &[], &[2]));
    std::thread::sleep(Duration::from_millis(300));
    let base = got();
    rt.block_on(send(&w, 0, "three"));
    let want: Vec<usize> = base
        .iter()
        .zip([1, 1, 0, 1, 0, 0])
        .map(|(b, d)| b + d)
        .collect();
    wait_for(&counts, |i| want[i]);
    assert_eq!(got(), want, "a removed member gets nothing more");
    assert_eq!(got()[4..], [0, 0], "non-members never receive");
}

/// The readers snapshot is exactly `can_read_seq`: the conversation's scope and each person's earliest join.
#[test]
fn message_readers_match_can_read_seq() {
    let rt = rt();
    let w = rt.block_on(world_of(4, 3, "mail"));
    rt.block_on(send(&w, 0, "one"));
    rt.block_on(change_members(&w, &[3], &[]));
    let (users, conv) = (w.users.clone(), w.conv.clone());
    rt.block_on(w.store.read(move |tx| {
        for u in &users {
            for seq in 0..3 {
                let want = messages::can_read_seq(tx, u, &conv, Some(seq))?;
                let mut ev = events::message_event_for_test(&conv, seq);
                let got = events::try_visible_to(tx, u, &ev)?;
                assert_eq!(got, want, "{} seq {seq}", u.id);
                ev = events::message_event_for_test(&conv, seq);
                assert_eq!(
                    events::snapshot_visible_for_test(tx, u, &ev)?,
                    want,
                    "{} seq {seq} (snapshot)",
                    u.id
                );
            }
        }
        Ok(())
    }))
    .unwrap();
}
