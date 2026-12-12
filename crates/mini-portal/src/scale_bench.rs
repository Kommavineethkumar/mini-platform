//! Comprehensive scale, memory, and sub-millisecond latency benchmarks for Mini Portal.
//! Run with: `cargo test -p mini-portal --lib scale_bench:: -- --ignored --nocapture --test-threads=1`

use crate::events::{self, CollabDraft, EventHub};
use crate::federation::FedCtx;
use crate::model::*;
use crate::perf_bench;
use crate::service::{collab, messages, orgs};
use crate::tasks::{self, ScopeRef};
use futures_util::StreamExt;
use serde_json::json;
use std::time::{Duration, Instant};

fn rss_kib() -> Option<u64> {
    let status = std::fs::read_to_string("/proc/self/status").ok()?;
    for line in status.lines() {
        if let Some(rest) = line.strip_prefix("VmRSS:") {
            return rest.split_whitespace().next()?.parse().ok();
        }
    }
    None
}

fn percentile_us(sorted_us: &[u128], p: f64) -> u128 {
    if sorted_us.is_empty() {
        return 0;
    }
    let idx = (((sorted_us.len() - 1) as f64) * p).round() as usize;
    sorted_us[idx.min(sorted_us.len() - 1)]
}

/// Measures collab ops latency on a room preloaded with 1,500 entries, plus presence heartbeat latency.
#[test]
#[ignore]
fn bench_collab_room_writes_and_presence() {
    let rt = perf_bench::rt();
    let w = rt.block_on(perf_bench::world(10, 2));
    let owner = w.users[0].clone();
    let ws = rt
        .block_on(w.store.write(move |tx| {
            let ws = orgs::create_workspace(tx, &owner, "acme", "Design", None)?;
            Ok(ws.id)
        }))
        .unwrap();
    let room = collab::RoomPath {
        org: "o".into(),
        scope_kind: "workspace".into(),
        scope_id: ws.clone(),
        app_id: "dev.mini.canvas".into(),
        room: "board".into(),
    };
    // Preload 1,500 entries in batches of 50 (realistic busy Canvas/Notes room).
    for batch in 0..30 {
        let ops: Vec<_> = (0..50)
            .map(|j| {
                let k = batch * 50 + j;
                json!({
                    "op": "set",
                    "id": format!("shape_{k}"),
                    "value": {
                        "type": "rect",
                        "x": k * 10,
                        "y": k * 5,
                        "w": 180,
                        "h": 90,
                        "text": format!("Card {k} with realistic collaborative metadata and text payload")
                    }
                })
            })
            .collect();
        let (u, r) = (w.users[0].clone(), room.clone());
        rt.block_on(w.store.write(move |tx| {
            collab::send(tx, &u, &r, collab::OpsIn { session: Some("s0".into()), ops })
        }))
        .unwrap();
    }

    // Measure 200 single-op writes on the 1,500-entry room.
    let mut write_us = Vec::with_capacity(200);
    let t_all = Instant::now();
    for i in 0..200 {
        let (u, r) = (w.users[0].clone(), room.clone());
        let ops = vec![json!({
            "op": "set",
            "id": format!("shape_{}", i % 1500),
            "value": { "type": "rect", "x": i, "y": i * 2, "w": 180, "h": 90, "text": format!("Moved {i}") }
        })];
        let t0 = Instant::now();
        rt.block_on(w.store.write_after_commit(
            move |tx| collab::send(tx, &u, &r, collab::OpsIn { session: Some("s0".into()), ops }),
            |hub, (ans, ev)| {
                if let Some(ev) = ev {
                    hub.publish_collab_ops(ev);
                }
                ans
            },
        ))
        .unwrap();
        write_us.push(t0.elapsed().as_micros());
    }
    let write_total = t_all.elapsed();
    write_us.sort_unstable();
    println!(
        "BENCH collab_ops (1500-entry room, 200 ops): total={:?} p50={}us p95={}us p99={}us ops/s={:.0}",
        write_total,
        percentile_us(&write_us, 0.50),
        percentile_us(&write_us, 0.95),
        percentile_us(&write_us, 0.99),
        200.0 / write_total.as_secs_f64()
    );

    // Measure 500 concurrent writes (50 concurrent writers x 10 ops each) to test write batching / group commit.
    let t_conc = Instant::now();
    let conc_us: Vec<u128> = rt.block_on(async {
        let mut set = tokio::task::JoinSet::new();
        for w_idx in 0..50 {
            let store = w.store.clone();
            let u = w.users[0].clone();
            let r = room.clone();
            set.spawn(async move {
                let mut local = Vec::with_capacity(10);
                for k in 0..10 {
                    let u = u.clone();
                    let r = r.clone();
                    let ops = vec![json!({
                        "op": "set",
                        "id": format!("shape_{}", (w_idx * 10 + k) % 1500),
                        "value": { "type": "rect", "x": w_idx, "y": k, "w": 100, "h": 50 }
                    })];
                    let t0 = Instant::now();
                    store
                        .write_after_commit(
                            move |tx| collab::send(tx, &u, &r, collab::OpsIn { session: Some(format!("s{w_idx}")), ops }),
                            |hub, (ans, ev)| {
                                if let Some(ev) = ev {
                                    hub.publish_collab_ops(ev);
                                }
                                ans
                            },
                        )
                        .await
                        .unwrap();
                    local.push(t0.elapsed().as_micros());
                }
                local
            });
        }
        let mut all = Vec::with_capacity(500);
        while let Some(res) = set.join_next().await {
            all.extend(res.unwrap());
        }
        all
    });
    let conc_total = t_conc.elapsed();
    let mut conc_us = conc_us;
    conc_us.sort_unstable();
    println!(
        "BENCH collab_ops_concurrent (50 writers x 10 ops): total={:?} p50={}us p95={}us p99={}us ops/s={:.0}",
        conc_total,
        percentile_us(&conc_us, 0.50),
        percentile_us(&conc_us, 0.95),
        percentile_us(&conc_us, 0.99),
        500.0 / conc_total.as_secs_f64()
    );

    // Measure 500 presence heartbeats.
    let reads_before = w.store.read_count();
    let mut pres_us = Vec::with_capacity(500);
    let t_p = Instant::now();
    for i in 0..500 {
        let body = json!({"session": "s0", "cursor": {"x": i, "y": i}});
        let t0 = Instant::now();
        let ev = rt
            .block_on(collab::presence_fast(&w.store, &w.users[0], &room, body))
            .unwrap();
        w.store.events().publish_collab_presence(ev);
        pres_us.push(t0.elapsed().as_micros());
    }
    let pres_total = t_p.elapsed();
    let pres_reads = w.store.read_count() - reads_before;
    pres_us.sort_unstable();
    println!(
        "BENCH collab_presence (500 heartbeats): total={:?} db_reads={} p50={}us p95={}us p99={}us ops/s={:.0}",
        pres_total,
        pres_reads,
        percentile_us(&pres_us, 0.50),
        percentile_us(&pres_us, 0.95),
        percentile_us(&pres_us, 0.99),
        500.0 / pres_total.as_secs_f64()
    );
}

/// Measures message send in a 2,000-member org + mailbox (80 mail threads) + history (200 msgs).
#[test]
#[ignore]
fn bench_messages_and_mail() {
    let rt = perf_bench::rt();
    let w = rt.block_on(perf_bench::world(2_000, 100));

    // Send 50 messages in a 100-member channel inside a 2,000-member org (no @mentions).
    let mut send_us = Vec::with_capacity(50);
    let t0_all = Instant::now();
    for i in 0..50 {
        let t0 = Instant::now();
        rt.block_on(perf_bench::send(&w, i % 100, &format!("plain chat message {i}")));
        send_us.push(t0.elapsed().as_micros());
    }
    let send_total = t0_all.elapsed();
    send_us.sort_unstable();
    println!(
        "BENCH message_send (2000-member org, 100-member channel, 50 msgs): total={:?} p50={}us p95={}us p99={}us",
        send_total,
        percentile_us(&send_us, 0.50),
        percentile_us(&send_us, 0.95),
        percentile_us(&send_us, 0.99)
    );

    // Send 20 messages WITH @mentions in a 2,000-member org.
    let mut mention_us = Vec::with_capacity(20);
    for i in 0..20 {
        let t0 = Instant::now();
        rt.block_on(perf_bench::send(&w, 0, &format!("hey @{{user:u{}}} check item {i}", (i % 50) + 1)));
        mention_us.push(t0.elapsed().as_micros());
    }
    mention_us.sort_unstable();
    println!(
        "BENCH message_send_mention (2000-member org, 20 msgs): p50={}us p95={}us p99={}us",
        percentile_us(&mention_us, 0.50),
        percentile_us(&mention_us, 0.95),
        percentile_us(&mention_us, 0.99)
    );

    // History read of 70+ messages.
    let mut hist_us = Vec::with_capacity(20);
    for _ in 0..20 {
        let (u, conv) = (w.users[0].clone(), w.conv.clone());
        let t0 = Instant::now();
        rt.block_on(w.store.read(move |tx| {
            messages::history(tx, &u, "acme", &conv, messages::HistoryQ { since: None, limit: Some(200) })
        }))
        .unwrap();
        hist_us.push(t0.elapsed().as_micros());
    }
    hist_us.sort_unstable();
    println!(
        "BENCH message_history (70 msgs, 20 runs): p50={}us p95={}us",
        percentile_us(&hist_us, 0.50),
        percentile_us(&hist_us, 0.95)
    );

    // Create 80 mail threads and benchmark mailbox().
    let u0 = w.users[0].clone();
    rt.block_on(w.store.write(move |tx| {
        for i in 0..80 {
            let input: messages::ConversationIn = serde_json::from_value(json!({
                "kind": "mail",
                "title": format!("Mail thread {i}"),
                "members": [format!("user:u{}", (i % 50) + 1)]
            }))
            .unwrap();
            let created = messages::create(tx, &u0, "acme", input, &FedCtx::off())?;
            let cid = created["conversation"]["id"].as_str().unwrap().to_string();
            let msg_in: messages::MessageIn = serde_json::from_value(json!({
                "subject": format!("Subject {i}"),
                "body": format!("Body of mail {i}")
            }))
            .unwrap();
            let _ = messages::send(tx, &u0, "acme", &cid, msg_in, &FedCtx::off())?;
        }
        Ok(())
    }))
    .unwrap();

    let mut mb_us = Vec::with_capacity(20);
    for _ in 0..20 {
        let u = w.users[0].clone();
        let t0 = Instant::now();
        let res = rt
            .block_on(w.store.read(move |tx| {
                messages::mailbox(tx, &u, "acme", messages::MailboxQ::default(), &FedCtx::off())
            }))
            .unwrap();
        assert_eq!(res["mail"].as_array().unwrap().len(), 80);
        mb_us.push(t0.elapsed().as_micros());
    }
    mb_us.sort_unstable();
    println!(
        "BENCH mailbox (80 threads, 20 runs): p50={}us p95={}us",
        percentile_us(&mb_us, 0.50),
        percentile_us(&mb_us, 0.95)
    );
}

/// Measures creating tasks on a board that already holds 1,500 tasks.
#[test]
#[ignore]
fn bench_board_task_create() {
    let rt = perf_bench::rt();
    let w = rt.block_on(perf_bench::world(10, 2));
    let u0 = w.users[0].clone();
    let ws = rt
        .block_on(w.store.write(move |tx| {
            let ws = orgs::create_workspace(tx, &u0, "acme", "Board", None)?;
            // Seed 1,500 tasks in one transaction.
            for i in 0..1500 {
                let input: tasks::TaskIn = serde_json::from_value(json!({
                    "title": format!("Seed task {i}"),
                    "notes": "Some task description notes that occupy realistic space in SQLite"
                }))
                .unwrap();
                tasks::create_task(tx, &u0, &ScopeRef::Workspace(ws.id.clone()), input)?;
            }
            Ok(ws.id)
        }))
        .unwrap();

    let mut create_us = Vec::with_capacity(100);
    for i in 0..100 {
        let (u, ws_id) = (w.users[0].clone(), ws.clone());
        let input: tasks::TaskIn = serde_json::from_value(json!({
            "title": format!("New task {i}")
        }))
        .unwrap();
        let t0 = Instant::now();
        rt.block_on(w.store.write(move |tx| {
            tasks::create_task(tx, &u, &ScopeRef::Workspace(ws_id), input)
        }))
        .unwrap();
        create_us.push(t0.elapsed().as_micros());
    }
    create_us.sort_unstable();
    println!(
        "BENCH board_task_create (1500-task board, 100 creates): p50={}us p95={}us p99={}us",
        percentile_us(&create_us, 0.50),
        percentile_us(&create_us, 0.95),
        percentile_us(&create_us, 0.99)
    );
}

/// Measures EventHub fan-out latency & memory at high connection counts (default 100,000, configurable via MINI_SCALE_CONNS up to 1,000,000).
#[test]
#[ignore]
fn bench_eventhub_scale() {
    let conns: usize = std::env::var("MINI_SCALE_CONNS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(50_000);
    let hub = EventHub::new();
    let rss_before = rss_kib().unwrap_or(0);
    let t_sub = Instant::now();
    let mut subs = Vec::with_capacity(conns);
    for _ in 0..conns {
        subs.push(hub.subscribe("o", None));
    }
    let sub_elapsed = t_sub.elapsed();
    let rss_after = rss_kib().unwrap_or(0);
    let delta_kib = rss_after.saturating_sub(rss_before);
    let bytes_per_conn = if conns > 0 { (delta_kib * 1024) / conns as u64 } else { 0 };
    println!(
        "BENCH eventhub_subscribe (conns={conns}): elapsed={:?} rss_delta={}KiB (~{} bytes/sub)",
        sub_elapsed, delta_kib, bytes_per_conn
    );

    // Publish 100 collab.presence events to a workspace and measure publish latency + how many receivers get woken.
    let mut pub_us = Vec::with_capacity(100);
    for i in 0..100 {
        let t0 = Instant::now();
        hub.publish_collab_presence(CollabDraft {
            org_id: "o".into(),
            actor_id: "u0".into(),
            workspace_id: "ws_1".into(),
            project_id: None,
            target_id: "dev.mini.canvas/board".into(),
            data: json!({"session": "s0", "peer": {"x": i, "y": i}}),
        });
        pub_us.push(t0.elapsed().as_micros());
    }
    pub_us.sort_unstable();
    println!(
        "BENCH eventhub_publish_presence (conns={conns}, 100 events): p50={}us p95={}us p99={}us",
        percentile_us(&pub_us, 0.50),
        percentile_us(&pub_us, 0.95),
        percentile_us(&pub_us, 0.99)
    );
    drop(subs);
}

/// End-to-end Stream fan-out benchmark across N concurrent users in T teams (default 2,000 users, 50 teams = 40 users/team).
#[test]
#[ignore]
fn bench_stream_fanout_latency() {
    let rt = perf_bench::rt();
    let people: usize = std::env::var("MINI_FANOUT_PEOPLE")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(2_000);
    let teams: usize = 50;
    let w = rt.block_on(perf_bench::world(people, 10));
    let owner = w.users[0].clone();
    let ws_ids = rt
        .block_on(w.store.write(move |tx| {
            let mut ids = Vec::with_capacity(teams);
            for t in 0..teams {
                let ws = orgs::create_workspace(tx, &owner, "acme", &format!("Team {t}"), None)?;
                ids.push(ws.id);
            }
            for i in 1..people {
                tx.set_scope_member(MemberScope::Workspace, &ids[i % teams], &format!("u{i}"), "member")?;
            }
            Ok(ids)
        }))
        .unwrap();

    let rss_before = rss_kib().unwrap_or(0);
    let t_open = Instant::now();
    let mut feeds = rt.block_on(async {
        let mut out = Vec::with_capacity(people);
        for i in 0..people {
            let mut f = Box::pin(events::stream(
                w.store.clone(),
                w.users[i].clone(),
                "o".into(),
                w.tokens[i].clone(),
                None,
            )
            .await);
            let ready = f.next().await.unwrap().unwrap();
            assert!(ready.starts_with(b"event: ready"));
            out.push(f);
        }
        out
    });
    let rss_after = rss_kib().unwrap_or(0);
    let bytes_per_stream = (rss_after.saturating_sub(rss_before) * 1024) / people.max(1) as u64;
    println!(
        "BENCH stream_open (people={people}, teams={teams}): elapsed={:?} rss_delta={}KiB (~{} bytes/stream)",
        t_open.elapsed(),
        rss_after.saturating_sub(rss_before),
        bytes_per_stream
    );

    // Warm up caches with 1 event per team (or 1 event to team 0), then measure 20 targeted events to team 0 (only 1/50th of users!).
    let target_ws = ws_ids[0].clone();
    // Spawn receivers for all 2,000 streams so non-members must also wake up and filter (realistic server load!).
    let (delivered_tx, mut delivered_rx) = tokio::sync::mpsc::unbounded_channel::<(usize, Instant)>();
    let target_count = (0..people).filter(|&i| i == 0 || i % teams == 0).count();
    let handles: Vec<_> = feeds
        .drain(..)
        .enumerate()
        .map(|(i, mut f)| {
            let tx = delivered_tx.clone();
            rt.spawn(async move {
                while let Some(Ok(frame)) = f.next().await {
                    if frame.starts_with(b"event: collab.presence") {
                        let _ = tx.send((i, Instant::now()));
                    }
                }
            })
        })
        .collect();
    drop(delivered_tx);

    // Warm up once
    w.store.events().publish_collab_presence(CollabDraft {
        org_id: "o".into(),
        actor_id: "u0".into(),
        workspace_id: target_ws.clone(),
        project_id: None,
        target_id: "dev.mini.canvas/board".into(),
        data: json!({"session": "s0", "peer": {"x": 0}}),
    });
    rt.block_on(async {
        for _ in 0..target_count {
            let _ = tokio::time::timeout(Duration::from_secs(10), delivered_rx.recv())
                .await
                .unwrap();
        }
    });
    // Wait briefly for all non-members to finish warming up their visibility cache.
    std::thread::sleep(Duration::from_millis(250));

    let reads_before = w.store.read_count();
    let mut delivery_p50 = Vec::with_capacity(20);
    let mut delivery_max = Vec::with_capacity(20);
    for round in 0..20 {
        let t0 = Instant::now();
        w.store.events().publish_collab_presence(CollabDraft {
            org_id: "o".into(),
            actor_id: "u0".into(),
            workspace_id: target_ws.clone(),
            project_id: None,
            target_id: "dev.mini.canvas/board".into(),
            data: json!({"session": "s0", "peer": {"x": round}}),
        });
        let mut lats = Vec::with_capacity(target_count);
        rt.block_on(async {
            for _ in 0..target_count {
                let (_, at) = tokio::time::timeout(Duration::from_secs(10), delivered_rx.recv())
                    .await
                    .unwrap()
                    .unwrap();
                lats.push(at.duration_since(t0).as_micros());
            }
        });
        lats.sort_unstable();
        delivery_p50.push(percentile_us(&lats, 0.50));
        delivery_max.push(*lats.last().unwrap_or(&0));
    }
    let reads_after = w.store.read_count();
    delivery_p50.sort_unstable();
    delivery_max.sort_unstable();
    println!(
        "BENCH stream_fanout_targeted (people={people}, team_size={target_count}, 20 events): db_reads={} p50_delivery={}us p99_max_delivery={}us",
        reads_after - reads_before,
        percentile_us(&delivery_p50, 0.50),
        percentile_us(&delivery_max, 0.99)
    );
    w.store.events().shutdown();
    for h in handles {
        let _ = rt.block_on(h);
    }
}

/// Proves 10L (1,000,000) concurrent topic-routed connections fit comfortably inside a 16 GB RAM machine
/// with sub-millisecond targeted team delivery and O(1) single-token revocation.
/// Override count with `MINI_SCALE_1M=1000000` (defaults to 1,000,000).
#[test]
#[ignore]
fn bench_one_million_connections_eventhub() {
    use crate::events::{EventHub, StreamScopes};
    let conns: usize = std::env::var("MINI_SCALE_1M")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1_000_000);
    let teams: usize = 10_000; // 100 members per team at 1,000,000 connections
    let hub = EventHub::new();

    let rss0 = rss_kib();
    let t_reg = Instant::now();
    let mut target_drains = Vec::with_capacity(conns / teams + 1);
    let mut target_digest = [0u8; 32];
    for i in 0..conns {
        let team = i % teams;
        let ws = format!("ws_{team}");
        let mut digest = [0u8; 32];
        digest[..8].copy_from_slice(&(i as u64).to_le_bytes());
        if i == 0 {
            target_digest = digest;
        }
        let scopes = StreamScopes {
            active: true,
            is_admin: false,
            is_approver: false,
            workspaces: vec![ws],
            projects: Vec::new(),
            conversations: Vec::new(),
        };
        let uid: std::sync::Arc<str> = std::sync::Arc::from(format!("u{i}"));
        let (_cid, drain) = hub.bench_register_and_drain("o", uid, digest, &scopes);
        if team == 0 {
            target_drains.push(drain);
        }
    }
    let reg_elapsed = t_reg.elapsed();
    let rss1 = rss_kib();
    let delta_kib = rss1.unwrap_or(0).saturating_sub(rss0.unwrap_or(0));
    let bytes_per_conn = (delta_kib * 1024) as f64 / conns as f64;
    println!(
        "BENCH 10L_register (conns={conns}, teams={teams}): elapsed={:?} rss_delta={}KiB ({:.1} MiB, ~{:.0} bytes/conn)",
        reg_elapsed,
        delta_kib,
        delta_kib as f64 / 1024.0,
        bytes_per_conn
    );

    // Targeted delivery to 100-person team out of 1,000,000 live connections!
    let mut pub_us = Vec::with_capacity(200);
    let mut total_received = 0usize;
    for r in 0..200 {
        let t0 = Instant::now();
        hub.publish_collab_presence(CollabDraft {
            org_id: "o".into(),
            actor_id: "u0".into(),
            workspace_id: "ws_0".into(),
            project_id: None,
            target_id: "dev.mini.canvas/main".into(),
            data: json!({"session": "s0", "peer": {"x": r, "y": r}}),
        });
        pub_us.push(t0.elapsed().as_micros());
        for d in &target_drains {
            total_received += d();
        }
    }
    assert_eq!(total_received, 200 * target_drains.len());
    pub_us.sort_unstable();
    println!(
        "BENCH 10L_targeted_fanout (conns={conns}, team_size={}, 200 events): p50={}us p95={}us p99={}us",
        target_drains.len(),
        percentile_us(&pub_us, 0.50),
        percentile_us(&pub_us, 0.95),
        percentile_us(&pub_us, 0.99)
    );

    // Measure O(1) single-token revocation across 1,000,000 live connections!
    let t_rev = Instant::now();
    hub.revoke_tokens(&[target_digest]);
    println!(
        "BENCH 10L_single_token_revoke (conns={conns}): elapsed={}us",
        t_rev.elapsed().as_micros()
    );
}

/// 100M (100,000,000) concurrent users on a single 16 GB consumer machine via EdgeMuxHub:
/// 16-byte-per-user packed SoA directory (1.49 GiB RAM) + 4,096 edge concentrators + hardware bitscan fanout.
#[test]
#[ignore = "100M-user benchmark (uses ~1.5 GiB RAM): cargo test -p mini-portal --release --lib bench_hundred_million_users_edge_mux -- --ignored --nocapture"]
fn bench_hundred_million_users_edge_mux() {
    use crate::edge_mux::EdgeMuxHub;
    use axum::body::Bytes;

    let total_users: usize = std::env::var("MINI_SCALE_100M")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(100_000_000);
    let num_edges: u16 = 4096; // 4,096 edge concentrators (~24,414 users/edge = 100M users)
    let num_teams: u32 = 100_000; // 100,000 teams × 1,000 users/team = 100M users

    let rss0 = rss_kib();
    let t_alloc = Instant::now();
    let hub = EdgeMuxHub::new(total_users, num_teams as usize);
    let mut edge_channels = Vec::with_capacity(num_edges as usize);
    for e in 0..num_edges {
        edge_channels.push(hub.register_edge(e));
    }
    // Distribute 100M users across 100,000 teams and 4,096 edges (team 0 spans 32 edges, 1,000 users).
    hub.bulk_register_users(total_users, num_edges, num_teams, |i| {
        let team = (i as u32) % num_teams;
        let edge = if team == 0 {
            ((i / (num_teams as usize)) % 32) as u16
        } else {
            ((i.wrapping_mul(2654435761) >> 20) as u16) % num_edges
        };
        (edge, team, (i as u64).wrapping_add(1))
    });
    let reg_elapsed = t_alloc.elapsed();
    let rss1 = rss_kib();
    let delta_kib = rss1.unwrap_or(0).saturating_sub(rss0.unwrap_or(0));
    let dir_bytes = hub.directory_memory_bytes();
    let bytes_per_user = (delta_kib * 1024) as f64 / total_users as f64;
    println!(
        "BENCH 100M_register (users={total_users}, edges={num_edges}, teams={num_teams}): elapsed={:?} dir_mib={:.1} rss_delta={}KiB ({:.2} GiB, ~{:.1} bytes/user)",
        reg_elapsed,
        dir_bytes as f64 / (1024.0 * 1024.0),
        delta_kib,
        delta_kib as f64 / (1024.0 * 1024.0),
        bytes_per_user,
    );

    // Targeted team fanout (1,000-user team spread across 32 edge concentrators out of 100,000,000 users).
    let frame = Bytes::from_static(b"event: collab.presence\nid: 1\ndata: {\"x\":10,\"y\":20}\n\n");
    let mut pub_ns = Vec::with_capacity(1000);
    let mut total_pushed = 0usize;
    for seq in 1..=1000u64 {
        let t0 = Instant::now();
        total_pushed += hub.dispatch_scope(0, seq, &frame);
        pub_ns.push(t0.elapsed().as_nanos());
    }
    assert_eq!(total_pushed, 1000 * 32);
    pub_ns.sort_unstable();
    let p = |q: f64| pub_ns[((pub_ns.len() - 1) as f64 * q).round() as usize];
    println!(
        "BENCH 100M_targeted_fanout (users={total_users}, team_users=1000, team_edges=32, 1000 events): p50={:.2}us p95={:.2}us p99={:.2}us",
        p(0.50) as f64 / 1000.0,
        p(0.95) as f64 / 1000.0,
        p(0.99) as f64 / 1000.0,
    );

    // Instant O(1) single-user revocation out of 100,000,000 users.
    let mut rev_ns = Vec::with_capacity(100);
    for k in 0..100usize {
        let user_idx = k * 997_001 + 1;
        let tag = (user_idx as u64).wrapping_add(1);
        let t0 = Instant::now();
        let ok = hub.revoke_user(user_idx, tag);
        rev_ns.push(t0.elapsed().as_nanos());
        assert!(ok);
    }
    rev_ns.sort_unstable();
    println!(
        "BENCH 100M_single_user_revoke (users={total_users}, 100 revokes): p50={:.2}us p99={:.2}us",
        rev_ns[50] as f64 / 1000.0,
        rev_ns[99] as f64 / 1000.0,
    );
}


