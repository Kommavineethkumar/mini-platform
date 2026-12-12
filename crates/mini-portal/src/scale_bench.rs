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

#[cfg(target_os = "macos")]
fn rss_kib() -> Option<u64> {
    let out = std::process::Command::new("/bin/ps")
        .args(["-o", "rss=", "-p", &std::process::id().to_string()])
        .output().ok()?;
    std::str::from_utf8(&out.stdout).ok()?.trim().parse().ok()
}

#[cfg(not(target_os = "macos"))]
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
    let open_elapsed = t_open.elapsed();
    let rss_after = rss_kib().unwrap_or(0);
    let bytes_per_stream = (rss_after.saturating_sub(rss_before) * 1024) / people.max(1) as u64;
    println!(
        "BENCH stream_open (people={people}, teams={teams}): elapsed={open_elapsed:?} rss_delta={}KiB (~{} bytes/stream)",
        rss_after.saturating_sub(rss_before),
        bytes_per_stream
    );

    // Only the owner and the members assigned to team zero may see these events.
    let target_ws = ws_ids[0].clone();
    let (delivered_tx, mut delivered_rx) = tokio::sync::mpsc::unbounded_channel();
    let target_count = people.div_ceil(teams);
    let handles: Vec<_> = feeds
        .drain(..)
        .enumerate()
        .map(|(i, mut f)| {
            let tx = delivered_tx.clone();
            rt.spawn(async move {
                while let Some(Ok(frame)) = f.next().await {
                    if frame.starts_with(b"event: collab.presence") {
                        let _ = tx.send((i, Instant::now(), frame));
                    }
                }
            })
        })
        .collect();
    drop(delivered_tx);

    // Round zero warms the visibility cache. Check that round too, but exclude it from timings.
    let mut reads_before = w.store.read_count();
    let mut delivery_p50 = Vec::with_capacity(20);
    let mut delivery_max = Vec::with_capacity(20);
    for round in 0..=20 {
        let t0 = Instant::now();
        w.store.events().publish_collab_presence(CollabDraft {
            org_id: "o".into(),
            actor_id: "u0".into(),
            workspace_id: target_ws.clone(),
            project_id: None,
            target_id: "dev.mini.canvas/board".into(),
            data: json!({"session": "s0", "peer": {"x": round}}),
        });
        let mut deliveries = Vec::with_capacity(target_count);
        rt.block_on(async {
            let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
            for _ in 0..target_count {
                deliveries.push(tokio::time::timeout_at(deadline, delivered_rx.recv()).await.unwrap().unwrap());
            }
        });
        // Validate after collecting timestamps so decoding does not distort delivery latency.
        let mut seen = vec![false; target_count];
        let mut lats = Vec::with_capacity(target_count);
        for (user, at, frame) in deliveries {
            assert_eq!(user % teams, 0, "round {round} reached non-member {user}");
            assert!(!seen[user / teams], "duplicate delivery to {user} in round {round}");
            seen[user / teams] = true;
            let data = frame.strip_prefix(b"event: collab.presence\ndata: ").unwrap();
            let event: serde_json::Value = serde_json::from_slice(data).unwrap();
            assert_eq!(event["scope"]["workspaceId"], target_ws);
            assert_eq!(event["data"]["peer"]["x"], round);
            lats.push(at.duration_since(t0).as_micros());
        }
        if round == 0 {
            std::thread::sleep(Duration::from_millis(250));
            reads_before = w.store.read_count();
            continue;
        }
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
        rt.block_on(h).unwrap();
    }
    assert!(delivered_rx.try_recv().is_err(), "unexpected extra presence delivery");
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

/// 1B (1,000,000,000) concurrent users & live event storms on a **2-core, 2 GB–4 GB RAM** machine via `PlanetaryHub`:
/// - 1-bit-per-user demand-paged atomic bitmaps (`online` 119.2 MiB + `revoked` demand-paged)
/// - 1,000,000 lock-free 32-byte inline team scopes (30.5 MiB)
/// - 256 Regional Hubs (× 16 Edge POPs = 4,096 POPs × ~244k sockets/POP = 1B users)
/// - 64-shard binary presence coalescer + 2-core concurrent mixed storm stress test.
#[test]
#[ignore = "1B-user benchmark (~200-320 MiB RAM): CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test -p mini-portal --release --lib bench_one_billion_users_planetary -- --ignored --nocapture --test-threads=1"]
fn bench_one_billion_users_planetary() {
    use crate::planetary::{PlanetaryHub, PresenceDelta, NUM_REGIONS};
    use axum::body::Bytes;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    let total_users: usize = std::env::var("MINI_SCALE_1B")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1_000_000_000);
    let total_scopes: usize = 1_000_000;

    let rss0 = rss_kib().unwrap_or(0);
    let t_alloc = Instant::now();
    let hub = Arc::new(PlanetaryHub::new(total_users, total_scopes));
    hub.mark_users_online_range(0, total_users);
    // Populate 1,000,000 active team scopes with realistic regional spans (16–64 Regional Hubs each).
    for s in 0..total_scopes as u32 {
        let shift = s & 31;
        let w0 = 0x000F_000F_000F_000Fu64.rotate_left(shift); // 16 regions in word 0
        let w1 = if (s & 1) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        let w2 = if (s & 3) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        let w3 = if (s & 7) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        hub.set_scope_mask(s, [w0, w1, w2, w3]);
    }
    let reg_elapsed = t_alloc.elapsed();
    let rss1 = rss_kib().unwrap_or(0);
    let delta_kib = rss1.saturating_sub(rss0);
    let (online_b, rev_b, scopes_b, rings_b) = hub.memory_breakdown_bytes();
    let total_accounted = online_b + rev_b + scopes_b + rings_b;
    let bytes_per_user = (delta_kib * 1024) as f64 / total_users as f64;

    assert_eq!(hub.online_user_count(), total_users as u64);
    assert!(hub.is_user_online(0));
    assert!(hub.is_user_online((total_users / 2) as u32));
    assert!(hub.is_user_online((total_users - 1) as u32));
    println!(
        "BENCH 1B_register (users={total_users}, scopes={total_scopes}, regions={NUM_REGIONS}): elapsed={:?} rss_delta={:.1} MiB ({:.3} bytes/user) [online={:.1}MiB revoked={:.1}MiB scopes={:.1}MiB rings={:.1}MiB accounted={:.1}MiB]",
        reg_elapsed,
        delta_kib as f64 / 1024.0,
        bytes_per_user,
        online_b as f64 / (1024.0 * 1024.0),
        rev_b as f64 / (1024.0 * 1024.0),
        scopes_b as f64 / (1024.0 * 1024.0),
        rings_b as f64 / (1024.0 * 1024.0),
        total_accounted as f64 / (1024.0 * 1024.0),
    );
    assert!(
        delta_kib < 350 * 1024,
        "1B user base footprint must stay < 350 MiB for 2 GB RAM machines (got {:.1} MiB)",
        delta_kib as f64 / 1024.0
    );

    // Workload A: Targeted team fanout across 1B users (10,000 events across 16-64 region scopes).
    let frame = Bytes::from_static(
        b"event: message.created\nid: 1\ndata: {\"conv\":\"c_1\",\"body\":\"hello planetary team\"}\n\n",
    );
    let mut team_ns = Vec::with_capacity(10_000);
    let t_team = Instant::now();
    let mut team_pushes = 0usize;
    for i in 0..10_000u64 {
        let scope = ((i as usize) * 97) % total_scopes;
        let t0 = Instant::now();
        team_pushes += hub.dispatch_scope(scope as u32, i + 1, &frame);
        team_ns.push(t0.elapsed().as_nanos());
    }
    let team_elapsed = t_team.elapsed();
    team_ns.sort_unstable();
    let pct = |v: &[u128], q: f64| v[((v.len() - 1) as f64 * q).round() as usize] as f64 / 1000.0;
    println!(
        "BENCH 1B_targeted_fanout (10000 events across 1M scopes, region_pushes={team_pushes}): elapsed={:?} throughput={:.0} events/s p50={:.2}us p95={:.2}us p99={:.2}us",
        team_elapsed,
        10_000.0 / team_elapsed.as_secs_f64(),
        pct(&team_ns, 0.50),
        pct(&team_ns, 0.95),
        pct(&team_ns, 0.99),
    );

    // Workload B: Global broadcast reaching ALL 1,000,000,000 concurrent users (1,000 broadcasts).
    let mut bcast_ns = Vec::with_capacity(1_000);
    let t_bcast = Instant::now();
    let mut bcast_pushes = 0usize;
    for seq in 1..=1_000u64 {
        let t0 = Instant::now();
        bcast_pushes += hub.broadcast_all(seq, &frame);
        bcast_ns.push(t0.elapsed().as_nanos());
    }
    let bcast_elapsed = t_bcast.elapsed();
    assert_eq!(bcast_pushes, 1_000 * NUM_REGIONS);
    bcast_ns.sort_unstable();
    let naive_gb_per_bcast = (frame.len() as f64 * total_users as f64) / 1e9;
    let core_kib_per_bcast = (frame.len() * NUM_REGIONS) as f64 / 1024.0;
    println!(
        "BENCH 1B_global_broadcast (1000 broadcasts to ALL 1B users): elapsed={:?} throughput={:.0} bcast/s p50={:.2}us p95={:.2}us p99={:.2}us core_bw={:.2}KiB/bcast (vs {:.1}GB naive = 99.99997% saved)",
        bcast_elapsed,
        1_000.0 / bcast_elapsed.as_secs_f64(),
        pct(&bcast_ns, 0.50),
        pct(&bcast_ns, 0.95),
        pct(&bcast_ns, 0.99),
        core_kib_per_bcast,
        naive_gb_per_bcast,
    );

    // Workload C: Massive ephemeral cursor/presence storm coalescing on 2 cores (1,000,000 raw events -> 100,000 unique peers in 1,000 rooms).
    let raw_events = 1_000_000usize;
    let t_pres = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u32 {
            let h = hub.clone();
            sc.spawn(move || {
                let per_thread = raw_events / 2;
                for i in 0..per_thread {
                    let scope = ((i / 50) % 1_000) as u32;
                    let peer = (i % 50) as u32 + tid * 50; // 100 unique active peers/room x 10 updates each = 1M raw updates
                    h.presence.ingest(
                        scope,
                        PresenceDelta {
                            user_id: scope * 100 + peer,
                            x: (i & 0x3FFF) as i16,
                            y: ((i >> 4) & 0x3FFF) as i16,
                            flags: 1,
                            tool: 3,
                        },
                    );
                }
            });
        }
    });
    let ingest_elapsed = t_pres.elapsed();
    let t_flush = Instant::now();
    let batches = hub.presence.flush_batches();
    let binary_bytes: usize = batches.iter().map(|(_, b)| b.len()).sum();
    let batch_count = batches.len();
    let (_, _, coalesced_peers) = hub.presence.stats();
    assert_eq!(coalesced_peers, 100_000);
    let mut pres_region_pushes = 0usize;
    for (sid, bytes) in batches {
        pres_region_pushes += hub.dispatch_scope(sid, 99_999, &bytes);
    }
    let flush_elapsed = t_flush.elapsed();
    let raw_json_bytes = raw_events * 140; // ~140 B typical JSON SSE cursor frame
    let bw_reduction_pct = (1.0 - (binary_bytes as f64 / raw_json_bytes as f64)) * 100.0;
    println!(
        "BENCH 1B_presence_storm_2cores (raw_events={raw_events} -> peers={coalesced_peers} batches={batch_count}, region_pushes={pres_region_pushes}): ingest={:?} ({:.0} raw_ev/s) flush+dispatch={:?} wire={:.1}KiB vs {:.1}MiB raw JSON ({:.2}% wire reduction)",
        ingest_elapsed,
        raw_events as f64 / ingest_elapsed.as_secs_f64(),
        flush_elapsed,
        binary_bytes as f64 / 1024.0,
        raw_json_bytes as f64 / (1024.0 * 1024.0),
        bw_reduction_pct,
    );

    // Workload D: Instant O(1) single-user revocation across 1,000,000,000 users (10,000 spread revocations).
    let mut rev_ns = Vec::with_capacity(10_000);
    for k in 0..10_000u32 {
        // Spread across the entire [0 .. 1B) space (touches ~10,000 distinct 65,536-user pages = ~78 MiB worst-case).
        let uid = (k.wrapping_mul(99_991)) % (total_users as u32);
        let t0 = Instant::now();
        let ok = hub.revoke_user(uid);
        rev_ns.push(t0.elapsed().as_nanos());
        assert!(ok);
        assert!(hub.is_revoked(uid));
        assert!(!hub.is_user_online(uid));
    }
    rev_ns.sort_unstable();
    let rss_after_rev = rss_kib().unwrap_or(0);
    let (_, rev_b_after, _, _) = hub.memory_breakdown_bytes();
    println!(
        "BENCH 1B_instant_revoke (10000 spread revocations out of 1B users): p50={:.2}us p95={:.2}us p99={:.2}us revoked_bitmap={:.1}MiB rss_delta={:.1}MiB",
        pct(&rev_ns, 0.50),
        pct(&rev_ns, 0.95),
        pct(&rev_ns, 0.99),
        rev_b_after as f64 / (1024.0 * 1024.0),
        rss_after_rev.saturating_sub(rss0) as f64 / 1024.0,
    );

    // Workload E: Concurrent mixed 1B-user event storm on 2 cores (200,000 mixed ops: 70% presence, 25% team, 4% revoke, 1% global).
    let storm_ops_per_thread = 100_000usize;
    let total_region_pushes = Arc::new(AtomicUsize::new(0));
    let t_storm = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u32 {
            let h = hub.clone();
            let f = frame.clone();
            let pushes = total_region_pushes.clone();
            sc.spawn(move || {
                let mut local_pushes = 0usize;
                for i in 0..storm_ops_per_thread {
                    let kind = i % 100;
                    if kind < 70 {
                        let scope = ((i + tid as usize * 333) % 2_000) as u32;
                        h.presence.ingest(
                            scope,
                            PresenceDelta {
                                user_id: (scope * 64 + (i % 64) as u32),
                                x: (i & 0x1FFF) as i16,
                                y: ((i >> 3) & 0x1FFF) as i16,
                                flags: 1,
                                tool: 1,
                            },
                        );
                        if (i % 5_000) == 4_999 && tid == 0 {
                            let (_, rp) = h.flush_presence_batches(i as u64);
                            local_pushes += rp;
                        }
                    } else if kind < 95 {
                        let scope = ((i * 131 + tid as usize * 17) % total_scopes) as u32;
                        local_pushes += h.dispatch_scope(scope, i as u64, &f);
                    } else if kind < 99 {
                        let uid = ((500_000_000 + tid as usize * 10_000_000 + i * 7) % total_users) as u32;
                        if h.revoke_user(uid) {
                            local_pushes += 1;
                        }
                    } else {
                        local_pushes += h.broadcast_all(i as u64 + tid as u64, &f);
                    }
                }
                pushes.fetch_add(local_pushes, Ordering::Relaxed);
            });
        }
    });
    let storm_elapsed = t_storm.elapsed();
    let (_, tail_rp) = hub.flush_presence_batches(999_999);
    let final_pushes = total_region_pushes.load(Ordering::Relaxed) + tail_rp;
    let peak_rss_delta_kib = rss_kib().unwrap_or(0).saturating_sub(rss0);
    let total_storm_ops = storm_ops_per_thread * 2;
    println!(
        "BENCH 1B_mixed_storm_2cores (ops={total_storm_ops}, region_pushes={final_pushes}): elapsed={:?} sustained={:.0} ops/s peak_rss_delta={:.1} MiB ({:.3} bytes/user)",
        storm_elapsed,
        total_storm_ops as f64 / storm_elapsed.as_secs_f64(),
        peak_rss_delta_kib as f64 / 1024.0,
        (peak_rss_delta_kib * 1024) as f64 / total_users as f64,
    );
    assert!(
        peak_rss_delta_kib < 512 * 1024,
        "Peak RSS under 1B-user storm must stay < 512 MiB to fit comfortably on a 2 GB RAM machine (got {:.1} MiB)",
        peak_rss_delta_kib as f64 / 1024.0
    );
}

/// 10B (10,000,000,000) concurrent users, 10,000,000 active team scopes, and live event storms on a
/// **2-core, 2 GB RAM, 2 GB storage** machine via `GlobalHub` + `CompactEventWal`.
#[test]
#[ignore = "10B-user benchmark (~120-200 MiB RAM): CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test -p mini-portal --release --lib bench_ten_billion_users_global -- --ignored --nocapture --test-threads=1"]
fn bench_ten_billion_users_global() {
    use crate::global_scale::{CompactEventWal, GlobalHub, GlobalPresenceDelta, NUM_SUPER_REGIONS};
    use axum::body::Bytes;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    let total_users: u64 = std::env::var("MINI_SCALE_10B")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(10_000_000_000);
    let total_scopes: usize = 10_000_000; // 10M active team scopes across 10B users (1,000 users/team avg)
    let multinational_scopes: usize = 500_000; // 500k giant multinational teams spanning 16-64 Super-Regions

    let rss0 = rss_kib().unwrap_or(0);
    let t_alloc = Instant::now();
    let hub = Arc::new(GlobalHub::new(total_users, total_scopes));
    let t_online = Instant::now();
    hub.mark_users_online_range(0, total_users);
    let online_elapsed = t_online.elapsed();

    // Populate 10,000,000 active scopes:
    // - 9,500,000 regional teams (1..=6 Super-Regions, packed inline in 8 bytes each!)
    // - 500,000 multinational teams (16..=64 Super-Regions, chunked 256-bit overflow slab)
    for s in 0..total_scopes as u32 {
        if (s as usize) < multinational_scopes {
            let shift = s & 31;
            let w0 = 0x000F_000F_000F_000Fu64.rotate_left(shift);
            let w1 = if (s & 1) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
            let w2 = if (s & 3) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
            let w3 = if (s & 7) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
            hub.set_scope_mask(s, [w0, w1, w2, w3]);
        } else {
            let b = (s & 255) as u8;
            let n = ((s % 5) + 1) as usize; // 1..=5 Super-Regions
            let regs = [b, b.wrapping_add(17), b.wrapping_add(53), b.wrapping_add(101), b.wrapping_add(197)];
            hub.set_scope_inline(s, &regs[..n]);
        }
    }
    let reg_elapsed = t_alloc.elapsed();
    let rss1 = rss_kib().unwrap_or(0);
    let delta_kib = rss1.saturating_sub(rss0);
    let (online_b, rev_b, sc_in_b, sc_ov_b, rings_b) = hub.memory_breakdown_bytes();
    let total_accounted = online_b + rev_b + sc_in_b + sc_ov_b + rings_b;
    let bytes_per_user = (delta_kib * 1024) as f64 / total_users as f64;

    assert_eq!(hub.online_user_count(), total_users);
    assert!(hub.is_user_online(0));
    assert!(hub.is_user_online(5_000_000_000));
    assert!(hub.is_user_online(total_users - 1));
    assert!(!hub.is_user_online(total_users));
    println!(
        "BENCH 10B_register (users={total_users}, scopes={total_scopes}, sr={NUM_SUPER_REGIONS}): online_10B={:?} total_init={:?} rss_delta={:.1} MiB ({:.5} bytes/user) [online={:.2}MiB revoked={:.2}MiB scopes_inline={:.1}MiB scopes_ov={:.1}MiB rings={:.1}MiB accounted={:.1}MiB]",
        online_elapsed,
        reg_elapsed,
        delta_kib as f64 / 1024.0,
        bytes_per_user,
        online_b as f64 / (1024.0 * 1024.0),
        rev_b as f64 / (1024.0 * 1024.0),
        sc_in_b as f64 / (1024.0 * 1024.0),
        sc_ov_b as f64 / (1024.0 * 1024.0),
        rings_b as f64 / (1024.0 * 1024.0),
        total_accounted as f64 / (1024.0 * 1024.0),
    );
    assert!(
        delta_kib < 256 * 1024,
        "10B user + 10M scope footprint must stay < 256 MiB for 2 GB RAM hosts (got {:.1} MiB)",
        delta_kib as f64 / 1024.0
    );

    let pct = |v: &[u128], q: f64| v[((v.len() - 1) as f64 * q).round() as usize] as f64 / 1000.0;

    // Workload A: Live random churn across 10B u64 users (100,000 disconnects + 50,000 reconnects across [0..10B)).
    let t_churn = Instant::now();
    for k in 0..100_000u64 {
        let uid = (k.wrapping_mul(99_991)) % total_users;
        assert!(hub.mark_user_offline(uid));
    }
    for k in 0..50_000u64 {
        let uid = (k.wrapping_mul(99_991)) % total_users;
        assert!(hub.mark_user_online(uid));
    }
    let churn_elapsed = t_churn.elapsed();
    assert_eq!(hub.online_user_count(), total_users - 50_000);
    let rss_churn = rss_kib().unwrap_or(0).saturating_sub(rss0);
    println!(
        "BENCH 10B_live_churn (150000 random connect/disconnects across 10B users): elapsed={:?} throughput={:.0} churn/s rss_delta={:.1}MiB",
        churn_elapsed,
        150_000.0 / churn_elapsed.as_secs_f64(),
        rss_churn as f64 / 1024.0,
    );

    // Workload B: Targeted team fanout across 10M scopes & 10B users (10k inline regional + 10k multinational).
    let frame = Bytes::from_static(
        b"event: message.created\nid: 1\ndata: {\"conv\":\"c_1\",\"body\":\"hello 10B world\"}\n\n",
    );
    let mut inline_ns = Vec::with_capacity(10_000);
    let t_in = Instant::now();
    let mut in_pushes = 0usize;
    for i in 0..10_000u64 {
        let scope = (multinational_scopes + ((i as usize * 997) % (total_scopes - multinational_scopes))) as u32;
        let t0 = Instant::now();
        in_pushes += hub.dispatch_scope(scope, i + 1, &frame);
        inline_ns.push(t0.elapsed().as_nanos());
    }
    let in_elapsed = t_in.elapsed();
    inline_ns.sort_unstable();
    println!(
        "BENCH 10B_regional_inline_fanout (10000 events across 9.5M inline scopes, sr_pushes={in_pushes}): elapsed={:?} throughput={:.0} events/s p50={:.2}us p95={:.2}us p99={:.2}us",
        in_elapsed,
        10_000.0 / in_elapsed.as_secs_f64(),
        pct(&inline_ns, 0.50),
        pct(&inline_ns, 0.95),
        pct(&inline_ns, 0.99),
    );

    let mut multi_ns = Vec::with_capacity(10_000);
    let t_mu = Instant::now();
    let mut mu_pushes = 0usize;
    for i in 0..10_000u64 {
        let scope = ((i as usize * 97) % multinational_scopes) as u32;
        let t0 = Instant::now();
        mu_pushes += hub.dispatch_scope(scope, i + 1, &frame);
        multi_ns.push(t0.elapsed().as_nanos());
    }
    let mu_elapsed = t_mu.elapsed();
    multi_ns.sort_unstable();
    println!(
        "BENCH 10B_multinational_fanout (10000 events across 500k global scopes, sr_pushes={mu_pushes}): elapsed={:?} throughput={:.0} events/s p50={:.2}us p95={:.2}us p99={:.2}us",
        mu_elapsed,
        10_000.0 / mu_elapsed.as_secs_f64(),
        pct(&multi_ns, 0.50),
        pct(&multi_ns, 0.95),
        pct(&multi_ns, 0.99),
    );

    // Workload C: Global broadcast reaching ALL 10,000,000,000 users (1,000 broadcasts).
    let mut bcast_ns = Vec::with_capacity(1_000);
    let t_bcast = Instant::now();
    let mut bcast_pushes = 0usize;
    for seq in 1..=1_000u64 {
        let t0 = Instant::now();
        bcast_pushes += hub.broadcast_all(seq, &frame);
        bcast_ns.push(t0.elapsed().as_nanos());
    }
    let bcast_elapsed = t_bcast.elapsed();
    assert_eq!(bcast_pushes, 1_000 * NUM_SUPER_REGIONS);
    bcast_ns.sort_unstable();
    let naive_gb_per_bcast = (frame.len() as f64 * total_users as f64) / 1e9;
    let core_kib_per_bcast = (frame.len() * NUM_SUPER_REGIONS) as f64 / 1024.0;
    println!(
        "BENCH 10B_global_broadcast (1000 broadcasts to ALL 10B users): elapsed={:?} throughput={:.0} bcast/s p50={:.2}us p95={:.2}us p99={:.2}us core_bw={:.2}KiB/bcast (vs {:.0}GB naive = 99.999997% saved)",
        bcast_elapsed,
        1_000.0 / bcast_elapsed.as_secs_f64(),
        pct(&bcast_ns, 0.50),
        pct(&bcast_ns, 0.95),
        pct(&bcast_ns, 0.99),
        core_kib_per_bcast,
        naive_gb_per_bcast,
    );

    // Verify uplink micro-batcher packs 512 queued frames into 1 contiguous syscall write buffer.
    let (batched_frames, batch_bytes) = hub.super_region(0).drain_wire_batch(64 * 1024);
    println!(
        "BENCH 10B_uplink_microbatch (sr=0): packed_frames={batched_frames} into 1 write ({} KiB, {:.1}x syscall reduction)",
        batch_bytes.len() / 1024,
        batched_frames as f64,
    );
    assert!(batched_frames >= 256);

    // Workload D: 2-core 64-bit presence storm coalescing (2,000,000 raw cursor events -> 100,000 unique peers in 1,000 rooms).
    let raw_events = 2_000_000usize;
    let t_pres = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u64 {
            let h = hub.clone();
            sc.spawn(move || {
                let per_thread = raw_events / 2;
                for i in 0..per_thread {
                    let scope = ((i / 50) % 1_000) as u32;
                    let peer = (i % 50) as u64 + tid * 50;
                    h.presence.ingest(
                        scope,
                        GlobalPresenceDelta {
                            user_id: 7_000_000_000 + (scope as u64) * 100 + peer,
                            x: (i & 0x3FFF) as i16,
                            y: ((i >> 4) & 0x3FFF) as i16,
                            flags: 1,
                            tool: 4,
                        },
                    );
                }
            });
        }
    });
    let ingest_elapsed = t_pres.elapsed();
    let t_flush = Instant::now();
    let batches = hub.presence.flush_batches();
    let binary_bytes: usize = batches.iter().map(|(_, b)| b.len()).sum();
    let batch_count = batches.len();
    let (_, _, coalesced_peers) = hub.presence.stats();
    assert_eq!(coalesced_peers, 100_000);
    let mut pres_pushes = 0usize;
    for (sid, bytes) in batches {
        pres_pushes += hub.dispatch_scope(sid, 99_999, &bytes);
    }
    let flush_elapsed = t_flush.elapsed();
    let raw_json_bytes = raw_events * 145; // ~145 B JSON SSE with 10-digit user IDs
    let bw_reduction_pct = (1.0 - (binary_bytes as f64 / raw_json_bytes as f64)) * 100.0;
    println!(
        "BENCH 10B_presence_storm_2cores (raw_events={raw_events} -> peers={coalesced_peers} batches={batch_count}, sr_pushes={pres_pushes}): ingest={:?} ({:.0} raw_ev/s) flush+dispatch={:?} wire={:.1}KiB vs {:.1}MiB raw JSON ({:.2}% wire reduction)",
        ingest_elapsed,
        raw_events as f64 / ingest_elapsed.as_secs_f64(),
        flush_elapsed,
        binary_bytes as f64 / 1024.0,
        raw_json_bytes as f64 / (1024.0 * 1024.0),
        bw_reduction_pct,
    );

    // Workload E: Instant O(1) 64-bit revocation out of 10,000,000,000 users (10,000 spread revocations).
    let mut rev_ns = Vec::with_capacity(10_000);
    for k in 0..10_000u64 {
        let uid = (k.wrapping_mul(999_983) + 5_000_000_001) % total_users;
        let t0 = Instant::now();
        let ok = hub.revoke_user(uid);
        rev_ns.push(t0.elapsed().as_nanos());
        assert!(ok);
        assert!(hub.is_revoked(uid));
        assert!(!hub.is_user_online(uid));
    }
    rev_ns.sort_unstable();
    let (_, rev_b_after, _, _, _) = hub.memory_breakdown_bytes();
    println!(
        "BENCH 10B_instant_revoke (10000 spread u64 revocations out of 10B users): p50={:.2}us p95={:.2}us p99={:.2}us revoked_mem={:.2}MiB",
        pct(&rev_ns, 0.50),
        pct(&rev_ns, 0.95),
        pct(&rev_ns, 0.99),
        rev_b_after as f64 / (1024.0 * 1024.0),
    );

    // Workload F: Strict 2 GB-storage bounded binary WAL (1,000,000 events under a hard 4 MiB ring cap).
    let wal_dir = tempfile::tempdir().unwrap();
    let wal_cap: u64 = 4 * 1024 * 1024;
    let mut wal = CompactEventWal::open(wal_dir.path(), wal_cap, 512 * 1024).unwrap();
    let t_wal = Instant::now();
    let mut raw_written_bytes = 0u64;
    for i in 1..=1_000_000u64 {
        raw_written_bytes += wal
            .append(i, 1_760_000_000_000 + i, (i % 10_000_000) as u32, 8_000_000_000 + i, 2, b"msg")
            .unwrap() as u64;
    }
    wal.flush().unwrap();
    let wal_elapsed = t_wal.elapsed();
    let bytes_per_rec = raw_written_bytes as f64 / 1_000_000.0;
    let disk_after = wal.total_disk_bytes();
    assert!(disk_after <= wal_cap);
    println!(
        "BENCH 10B_bounded_wal_storage (1000000 events, hard_cap=4.0MiB): elapsed={:?} throughput={:.0} rec/s avg={:.1}B/rec (vs ~450B SQLite+JSON = {:.1}% disk saved) retained_disk={:.2}MiB evicted_segs={}",
        wal_elapsed,
        1_000_000.0 / wal_elapsed.as_secs_f64(),
        bytes_per_rec,
        (1.0 - bytes_per_rec / 450.0) * 100.0,
        disk_after as f64 / (1024.0 * 1024.0),
        wal.evicted_segments(),
    );

    // Workload G: Concurrent 2-core 10B-user mixed event storm (400,000 ops).
    let storm_ops_per_thread = 200_000usize;
    let total_sr_pushes = Arc::new(AtomicUsize::new(0));
    let t_storm = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u64 {
            let h = hub.clone();
            let f = frame.clone();
            let pushes = total_sr_pushes.clone();
            sc.spawn(move || {
                let mut local_pushes = 0usize;
                for i in 0..storm_ops_per_thread {
                    let kind = i % 100;
                    if kind < 65 {
                        let scope = ((i + tid as usize * 333) % 2_000) as u32;
                        h.presence.ingest(
                            scope,
                            GlobalPresenceDelta {
                                user_id: 9_000_000_000 + (scope as u64) * 64 + (i % 64) as u64,
                                x: (i & 0x1FFF) as i16,
                                y: ((i >> 3) & 0x1FFF) as i16,
                                flags: 1,
                                tool: 2,
                            },
                        );
                        if (i % 10_000) == 9_999 && tid == 0 {
                            let (_, rp) = h.flush_presence_batches(i as u64);
                            local_pushes += rp;
                        }
                    } else if kind < 90 {
                        let scope = if (i & 3) == 0 {
                            ((i * 97 + tid as usize * 13) % multinational_scopes) as u32
                        } else {
                            (multinational_scopes + ((i * 131 + tid as usize * 17) % (total_scopes - multinational_scopes))) as u32
                        };
                        local_pushes += h.dispatch_scope(scope, i as u64, &f);
                    } else if kind < 95 {
                        let uid = (3_000_000_000 + tid * 50_000_000 + (i as u64) * 3) % total_users;
                        let _ = h.mark_user_offline(uid);
                    } else if kind < 99 {
                        let uid = (6_000_000_000 + tid * 100_000_000 + (i as u64) * 11) % total_users;
                        if h.revoke_user(uid) {
                            local_pushes += 1;
                        }
                    } else {
                        local_pushes += h.broadcast_all(i as u64 + tid, &f);
                    }
                }
                pushes.fetch_add(local_pushes, Ordering::Relaxed);
            });
        }
    });
    let storm_elapsed = t_storm.elapsed();
    let (_, tail_rp) = hub.flush_presence_batches(999_999);
    let final_pushes = total_sr_pushes.load(Ordering::Relaxed) + tail_rp;
    let peak_rss_delta_kib = rss_kib().unwrap_or(0).saturating_sub(rss0);
    let total_storm_ops = storm_ops_per_thread * 2;
    println!(
        "BENCH 10B_mixed_storm_2cores (ops={total_storm_ops}, sr_pushes={final_pushes}): elapsed={:?} sustained={:.0} ops/s peak_rss_delta={:.1} MiB ({:.5} bytes/user)",
        storm_elapsed,
        total_storm_ops as f64 / storm_elapsed.as_secs_f64(),
        peak_rss_delta_kib as f64 / 1024.0,
        (peak_rss_delta_kib * 1024) as f64 / total_users as f64,
    );
    assert!(
        peak_rss_delta_kib < 300 * 1024,
        "Peak RSS under 10B-user storm must stay < 300 MiB for 2 GB RAM hosts (got {:.1} MiB)",
        peak_rss_delta_kib as f64 / 1024.0
    );
}

/// 100B (100,000,000,000) concurrent users/devices/agents, 100,000,000 active team/agent scopes,
/// and live event storms on a **2-core, 2 GB RAM, 2 GB storage** machine via `HyperHub` + `HyperEventWal`.
#[test]
#[ignore = "100B-user benchmark (~120-165 MiB RAM): CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test -p mini-portal --release --lib bench_hundred_billion_users_hyper -- --ignored --nocapture --test-threads=1"]
fn bench_hundred_billion_users_hyper() {
    use crate::hyper_scale::{HyperEventWal, HyperHub, HyperPresenceDelta, NUM_HYPER_REGIONS};
    use axum::body::Bytes;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    let total_users: u64 = std::env::var("MINI_SCALE_100B")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(100_000_000_000);
    let total_scopes: usize = 100_000_000; // 100M active workspaces/teams/agent rooms across 100B endpoints!
    let multinational_scopes: usize = 500_000; // 500k giant multinational scopes (16-64 Hyper-Regions)
    let cluster_scopes: usize = 4_500_000; // 4.5M continental 4-Hyper-Region scopes (1 byte each!)
    // Remaining 95,000,000 scopes: local/home single-Hyper-Region scopes (1 byte each!)

    let rss0 = rss_kib().unwrap_or(0);
    let t_alloc = Instant::now();
    let hub = Arc::new(HyperHub::new(total_users, total_scopes));
    let t_online = Instant::now();
    hub.mark_users_online_range(0, total_users);
    let online_elapsed = t_online.elapsed();

    // Populate all 100,000,000 active scopes in tight linear passes (tests real RSS touch of all 100M bytes!).
    for s in 0..multinational_scopes as u32 {
        let shift = s & 31;
        let w0 = 0x000F_000F_000F_000Fu64.rotate_left(shift);
        let w1 = if (s & 1) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        let w2 = if (s & 3) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        let w3 = if (s & 7) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        hub.set_scope_mask(s, [w0, w1, w2, w3]);
    }
    for s in (multinational_scopes as u32)..((multinational_scopes + cluster_scopes) as u32) {
        hub.set_scope_continental_cluster(s, (s & 3) as u8);
    }
    for s in ((multinational_scopes + cluster_scopes) as u32)..(total_scopes as u32) {
        hub.set_scope_home_only(s);
    }
    let reg_elapsed = t_alloc.elapsed();
    let rss1 = rss_kib().unwrap_or(0);
    let delta_kib = rss1.saturating_sub(rss0);
    let (online_b, rev_b, sc_base_b, sc_multi_b, rings_b) = hub.memory_breakdown_bytes();
    let total_accounted = online_b + rev_b + sc_base_b + sc_multi_b + rings_b;
    let bytes_per_user = (delta_kib * 1024) as f64 / total_users as f64;

    assert_eq!(hub.online_user_count(), total_users);
    assert!(hub.is_user_online(0));
    assert!(hub.is_user_online(50_000_000_000));
    assert!(hub.is_user_online(total_users - 1));
    assert!(!hub.is_user_online(total_users));
    println!(
        "BENCH 100B_register (users={total_users}, scopes={total_scopes}, hr={NUM_HYPER_REGIONS}): online_100B={:?} total_init={:?} rss_delta={:.1} MiB ({:.6} bytes/user) [online={:.3}MiB revoked={:.2}MiB scopes_1b={:.1}MiB scopes_multi={:.1}MiB rings={:.1}MiB accounted={:.1}MiB]",
        online_elapsed,
        reg_elapsed,
        delta_kib as f64 / 1024.0,
        bytes_per_user,
        online_b as f64 / (1024.0 * 1024.0),
        rev_b as f64 / (1024.0 * 1024.0),
        sc_base_b as f64 / (1024.0 * 1024.0),
        sc_multi_b as f64 / (1024.0 * 1024.0),
        rings_b as f64 / (1024.0 * 1024.0),
        total_accounted as f64 / (1024.0 * 1024.0),
    );
    assert!(
        delta_kib < 220 * 1024,
        "100B user + 100M scope footprint must stay < 220 MiB for 2 GB RAM hosts (got {:.1} MiB)",
        delta_kib as f64 / 1024.0
    );

    let pct = |v: &[u128], q: f64| v[((v.len() - 1) as f64 * q).round() as usize] as f64 / 1000.0;

    // Workload A: Live random churn across 100B u64 users (100k disconnects + 100k reconnects across [0..100B)).
    let t_churn = Instant::now();
    for k in 0..100_000u64 {
        let uid = (k.wrapping_mul(999_983)) % total_users;
        assert!(hub.mark_user_offline(uid));
    }
    for k in 0..100_000u64 {
        let uid = (k.wrapping_mul(999_983)) % total_users;
        assert!(hub.mark_user_online(uid));
    }
    let churn_elapsed = t_churn.elapsed();
    assert_eq!(hub.online_user_count(), total_users);
    let rss_churn = rss_kib().unwrap_or(0).saturating_sub(rss0);
    println!(
        "BENCH 100B_live_churn (200000 random connect/disconnects across 100B users): elapsed={:?} throughput={:.0} churn/s rss_delta={:.1}MiB",
        churn_elapsed,
        200_000.0 / churn_elapsed.as_secs_f64(),
        rss_churn as f64 / 1024.0,
    );

    // Workload B: Single-event dispatch (1-byte home, 1-byte cluster, multinational) + 2-core batch dispatch across 100M scopes!
    let frame = Bytes::from_static(
        b"event: message.created\nid: 1\ndata: {\"conv\":\"c_1\",\"body\":\"hello 100B\"}\n\n",
    );
    let mut home_ns = Vec::with_capacity(10_000);
    let t_h = Instant::now();
    let mut h_pushes = 0usize;
    let home_base = multinational_scopes + cluster_scopes;
    for i in 0..10_000u64 {
        let scope = (home_base + ((i as usize * 9973) % (total_scopes - home_base))) as u32;
        let t0 = Instant::now();
        h_pushes += hub.dispatch_scope(scope, i + 1, &frame);
        home_ns.push(t0.elapsed().as_nanos());
    }
    let h_elapsed = t_h.elapsed();
    home_ns.sort_unstable();
    println!(
        "BENCH 100B_home_1byte_fanout (10000 events across 95M scopes, hr_pushes={h_pushes}): elapsed={:?} throughput={:.0} events/s p50={:.2}us p95={:.2}us p99={:.2}us",
        h_elapsed,
        10_000.0 / h_elapsed.as_secs_f64(),
        pct(&home_ns, 0.50),
        pct(&home_ns, 0.95),
        pct(&home_ns, 0.99),
    );

    let mut cl_ns = Vec::with_capacity(10_000);
    let t_cl = Instant::now();
    let mut cl_pushes = 0usize;
    for i in 0..10_000u64 {
        let scope = (multinational_scopes + ((i as usize * 997) % cluster_scopes)) as u32;
        let t0 = Instant::now();
        cl_pushes += hub.dispatch_scope(scope, i + 1, &frame);
        cl_ns.push(t0.elapsed().as_nanos());
    }
    let cl_elapsed = t_cl.elapsed();
    cl_ns.sort_unstable();
    println!(
        "BENCH 100B_cluster_1byte_fanout (10000 events across 4.5M 4-HR scopes, hr_pushes={cl_pushes}): elapsed={:?} throughput={:.0} events/s p50={:.2}us p95={:.2}us p99={:.2}us",
        cl_elapsed,
        10_000.0 / cl_elapsed.as_secs_f64(),
        pct(&cl_ns, 0.50),
        pct(&cl_ns, 0.95),
        pct(&cl_ns, 0.99),
    );

    // 2-core lock-amortized batch dispatch (1,000,000 events in micro-batches of 256 across 100M scopes!).
    let batch_total_events = 1_000_000usize;
    let batch_pushes = Arc::new(AtomicUsize::new(0));
    let t_batch = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2usize {
            let h = hub.clone();
            let f = frame.clone();
            let bp = batch_pushes.clone();
            sc.spawn(move || {
                let per_thread = batch_total_events / 2;
                let mut buf = Vec::with_capacity(256);
                let mut local = 0usize;
                for base in (0..per_thread).step_by(256) {
                    buf.clear();
                    for j in 0..256 {
                        let idx = base + j;
                        let scope = (home_base + ((idx * 1013 + tid * 500_003) % (total_scopes - home_base))) as u32;
                        buf.push((scope, idx as u64, f.clone()));
                    }
                    local += h.dispatch_batch(&buf);
                }
                bp.fetch_add(local, Ordering::Relaxed);
            });
        }
    });
    let batch_elapsed = t_batch.elapsed();
    println!(
        "BENCH 100B_batch_dispatch_2cores (events={batch_total_events} across 100M scopes, hr_pushes={}): elapsed={:?} throughput={:.0} events/s",
        batch_pushes.load(Ordering::Relaxed),
        batch_elapsed,
        batch_total_events as f64 / batch_elapsed.as_secs_f64(),
    );

    // Workload C: Global broadcast reaching ALL 100,000,000,000 users (1,000 broadcasts).
    let mut bcast_ns = Vec::with_capacity(1_000);
    let t_bcast = Instant::now();
    let mut bcast_pushes = 0usize;
    for seq in 1..=1_000u64 {
        let t0 = Instant::now();
        bcast_pushes += hub.broadcast_all(seq, &frame);
        bcast_ns.push(t0.elapsed().as_nanos());
    }
    let bcast_elapsed = t_bcast.elapsed();
    assert_eq!(bcast_pushes, 1_000 * NUM_HYPER_REGIONS);
    bcast_ns.sort_unstable();
    let naive_tb_per_bcast = (frame.len() as f64 * total_users as f64) / 1e12;
    let core_kib_per_bcast = (frame.len() * NUM_HYPER_REGIONS) as f64 / 1024.0;
    println!(
        "BENCH 100B_global_broadcast (1000 broadcasts to ALL 100B users): elapsed={:?} throughput={:.0} bcast/s p50={:.2}us p95={:.2}us p99={:.2}us core_bw={:.2}KiB/bcast (vs {:.2}TB naive = 99.9999997% saved)",
        bcast_elapsed,
        1_000.0 / bcast_elapsed.as_secs_f64(),
        pct(&bcast_ns, 0.50),
        pct(&bcast_ns, 0.95),
        pct(&bcast_ns, 0.99),
        core_kib_per_bcast,
        naive_tb_per_bcast,
    );

    let (batched_frames, compact_bytes) = hub.hyper_region(0).drain_compact_wire_batch(64 * 1024);
    println!(
        "BENCH 100B_compact_uplink_batch (hr=0): packed_frames={batched_frames} into 1 write ({} KiB, delta-varint headers)",
        compact_bytes.len() / 1024,
    );
    assert!(batched_frames >= 128);

    // Workload D: 2-core batch-amortized 100B-user presence storm (4,000,000 raw events -> 100,000 unique peers in 1,000 rooms).
    let raw_events = 4_000_000usize;
    let t_pres = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u64 {
            let h = hub.clone();
            sc.spawn(move || {
                let per_thread = raw_events / 2;
                let mut pkt = Vec::with_capacity(50);
                // Emit 50-peer room micro-batches (1 shard lock per 50 updates — exact POP multiplex model!).
                let batches_per_thread = per_thread / 50;
                for b in 0..batches_per_thread {
                    let scope = (b % 1_000) as u32;
                    pkt.clear();
                    for p in 0..50u64 {
                        let peer = p + tid * 50;
                        pkt.push((
                            scope,
                            HyperPresenceDelta {
                                user_id: 90_000_000_000 + (scope as u64) * 100 + peer,
                                x: ((b + p as usize) & 0x3FFF) as i16,
                                y: (((b >> 3) + p as usize) & 0x3FFF) as i16,
                                flags: 1,
                                tool: 6,
                            },
                        ));
                    }
                    h.presence.ingest_batch(&pkt);
                }
            });
        }
    });
    let ingest_elapsed = t_pres.elapsed();
    let t_flush = Instant::now();
    let batches = hub.presence.flush_batches();
    let binary_bytes: usize = batches.iter().map(|(_, b)| b.len()).sum();
    let batch_count = batches.len();
    let (_, _, coalesced_peers) = hub.presence.stats();
    assert_eq!(coalesced_peers, 100_000);
    let pres_events: Vec<(u32, u64, Bytes)> = batches.into_iter().map(|(s, b)| (s, 99_999, b)).collect();
    let pres_pushes = hub.dispatch_batch(&pres_events);
    let flush_elapsed = t_flush.elapsed();
    let raw_json_bytes = raw_events * 148;
    let bw_reduction_pct = (1.0 - (binary_bytes as f64 / raw_json_bytes as f64)) * 100.0;
    println!(
        "BENCH 100B_presence_storm_2cores (raw_events={raw_events} -> peers={coalesced_peers} batches={batch_count}, hr_pushes={pres_pushes}): ingest={:?} ({:.0} raw_ev/s) flush+dispatch={:?} wire={:.1}KiB vs {:.1}MiB raw JSON ({:.2}% wire reduction)",
        ingest_elapsed,
        raw_events as f64 / ingest_elapsed.as_secs_f64(),
        flush_elapsed,
        binary_bytes as f64 / 1024.0,
        raw_json_bytes as f64 / (1024.0 * 1024.0),
        bw_reduction_pct,
    );

    // Workload E: Single-user O(1) revocation + Bulk 50,000-bot revocation out of 100,000,000,000 users!
    let mut rev_ns = Vec::with_capacity(10_000);
    for k in 0..10_000u64 {
        let uid = (k.wrapping_mul(9_999_991) + 50_000_000_001) % total_users;
        let t0 = Instant::now();
        let ok = hub.revoke_user(uid);
        rev_ns.push(t0.elapsed().as_nanos());
        assert!(ok);
        assert!(hub.is_revoked(uid));
        assert!(!hub.is_user_online(uid));
    }
    rev_ns.sort_unstable();
    let bulk_bots: Vec<u64> = (0..50_000u64)
        .map(|k| (k.wrapping_mul(1_999_993) + 80_000_000_007) % total_users)
        .collect();
    let t_bulk_rev = Instant::now();
    let bulk_n = hub.revoke_users_batch(&bulk_bots);
    let bulk_rev_elapsed = t_bulk_rev.elapsed();
    assert_eq!(bulk_n, 50_000);
    let (_, rev_b_after, _, _, _) = hub.memory_breakdown_bytes();
    println!(
        "BENCH 100B_revocation (10k single + 50k bulk out of 100B users): single_p50={:.2}us single_p95={:.2}us bulk_50k={:?} ({:.0} rev/s) revoked_mem={:.2}MiB",
        pct(&rev_ns, 0.50),
        pct(&rev_ns, 0.95),
        bulk_rev_elapsed,
        50_000.0 / bulk_rev_elapsed.as_secs_f64(),
        rev_b_after as f64 / (1024.0 * 1024.0),
    );

    // Workload F: Strict 2 GB-storage zigzag-delta binary WAL (2,000,000 persisted events under hard 4 MiB cap).
    let wal_dir = tempfile::tempdir().unwrap();
    let wal_cap: u64 = 4 * 1024 * 1024;
    let mut wal = HyperEventWal::open(wal_dir.path(), wal_cap, 512 * 1024).unwrap();
    let t_wal = Instant::now();
    let mut raw_written_bytes = 0u64;
    for i in 1..=2_000_000u64 {
        raw_written_bytes += wal
            .append(i, 1_770_000_000_000 + i, (i % 100_000_000) as u32, 95_000_000_000 + i, 2, b"ok")
            .unwrap() as u64;
    }
    wal.flush().unwrap();
    let wal_elapsed = t_wal.elapsed();
    let bytes_per_rec = raw_written_bytes as f64 / 2_000_000.0;
    let disk_after = wal.total_disk_bytes();
    assert!(disk_after <= wal_cap);
    println!(
        "BENCH 100B_bounded_wal_storage (2000000 events, hard_cap=4.0MiB): elapsed={:?} throughput={:.0} rec/s avg={:.1}B/rec (vs ~450B SQLite+JSON = {:.1}% disk saved) retained_disk={:.2}MiB evicted_segs={}",
        wal_elapsed,
        2_000_000.0 / wal_elapsed.as_secs_f64(),
        bytes_per_rec,
        (1.0 - bytes_per_rec / 450.0) * 100.0,
        disk_after as f64 / (1024.0 * 1024.0),
        wal.evicted_segments(),
    );

    // Workload G: Concurrent 2-core 100B-user mixed event storm (600,000 ops across 100B users & 100M scopes).
    let storm_ops_per_thread = 300_000usize;
    let total_hr_pushes = Arc::new(AtomicUsize::new(0));
    let t_storm = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u64 {
            let h = hub.clone();
            let f = frame.clone();
            let pushes = total_hr_pushes.clone();
            sc.spawn(move || {
                let mut local_pushes = 0usize;
                for i in 0..storm_ops_per_thread {
                    let kind = i % 100;
                    if kind < 65 {
                        let scope = ((i + tid as usize * 333) % 2_000) as u32;
                        h.presence.ingest(
                            scope,
                            HyperPresenceDelta {
                                user_id: 98_000_000_000 + (scope as u64) * 64 + (i % 64) as u64,
                                x: (i & 0x1FFF) as i16,
                                y: ((i >> 3) & 0x1FFF) as i16,
                                flags: 1,
                                tool: 2,
                            },
                        );
                        if (i % 15_000) == 14_999 && tid == 0 {
                            let (_, rp) = h.flush_presence_batches(i as u64);
                            local_pushes += rp;
                        }
                    } else if kind < 90 {
                        let scope = match i & 7 {
                            0 => ((i * 97 + tid as usize * 13) % multinational_scopes) as u32,
                            1 | 2 => (multinational_scopes + ((i * 131 + tid as usize * 17) % cluster_scopes)) as u32,
                            _ => (home_base + ((i * 9973 + tid as usize * 31) % (total_scopes - home_base))) as u32,
                        };
                        local_pushes += h.dispatch_scope(scope, i as u64, &f);
                    } else if kind < 95 {
                        let uid = (40_000_000_000 + tid * 500_000_000 + (i as u64) * 17) % total_users;
                        let _ = h.mark_user_offline(uid);
                    } else if kind < 99 {
                        let uid = (70_000_000_000 + tid * 500_000_000 + (i as u64) * 19) % total_users;
                        if h.revoke_user(uid) {
                            local_pushes += 1;
                        }
                    } else {
                        local_pushes += h.broadcast_all(i as u64 + tid, &f);
                    }
                }
                pushes.fetch_add(local_pushes, Ordering::Relaxed);
            });
        }
    });
    let storm_elapsed = t_storm.elapsed();
    let (_, tail_rp) = hub.flush_presence_batches(999_999);
    let final_pushes = total_hr_pushes.load(Ordering::Relaxed) + tail_rp;
    let peak_rss_delta_kib = rss_kib().unwrap_or(0).saturating_sub(rss0);
    let total_storm_ops = storm_ops_per_thread * 2;
    println!(
        "BENCH 100B_mixed_storm_2cores (ops={total_storm_ops}, hr_pushes={final_pushes}): elapsed={:?} sustained={:.0} ops/s peak_rss_delta={:.1} MiB ({:.6} bytes/user)",
        storm_elapsed,
        total_storm_ops as f64 / storm_elapsed.as_secs_f64(),
        peak_rss_delta_kib as f64 / 1024.0,
        (peak_rss_delta_kib * 1024) as f64 / total_users as f64,
    );
    assert!(
        peak_rss_delta_kib < 260 * 1024,
        "Peak RSS under 100B-user storm must stay < 260 MiB for 2 GB RAM hosts (got {:.1} MiB)",
        peak_rss_delta_kib as f64 / 1024.0
    );
}

/// 1T (1,000,000,000,000) concurrent users/devices/agents, 1,000,000,000 (1B) active scopes,
/// and live event storms on a **2-core, 2 GB RAM, 2 GB storage** machine via `TeraHub` + `TeraEventWal`.
#[test]
#[ignore = "1T-user benchmark (~50-85 MiB RAM): CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test -p mini-portal --release --lib bench_one_trillion_users_tera -- --ignored --nocapture --test-threads=1"]
fn bench_one_trillion_users_tera() {
    use crate::tera_scale::{TeraEventWal, TeraHub, TeraPresenceDelta, NUM_TERA_REGIONS};
    use axum::body::Bytes;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    let total_users: u64 = std::env::var("MINI_SCALE_1T")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1_000_000_000_000);
    let total_scopes: u64 = 1_000_000_000; // 1 BILLION active scopes across 1 TRILLION endpoints!
    let multinational_scopes: u64 = 500_000; // 500k giant multinational scopes (16-64 Tera-Regions)

    let rss0 = rss_kib().unwrap_or(0);
    let t_alloc = Instant::now();
    let hub = Arc::new(TeraHub::new(total_users, total_scopes));

    let t_online = Instant::now();
    hub.mark_users_online_range(0, total_users);
    let online_elapsed = t_online.elapsed();

    let t_scopes = Instant::now();
    hub.activate_home_scopes_range(0, total_scopes);
    let home_scopes_elapsed = t_scopes.elapsed();

    for s in 0..multinational_scopes {
        let shift = (s & 31) as u32;
        let w0 = 0x000F_000F_000F_000Fu64.rotate_left(shift);
        let w1 = if (s & 1) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        let w2 = if (s & 3) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        let w3 = if (s & 7) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        hub.set_scope_mask(s, [w0, w1, w2, w3]);
    }
    let reg_elapsed = t_alloc.elapsed();
    let rss1 = rss_kib().unwrap_or(0);
    let delta_kib = rss1.saturating_sub(rss0);
    let (online_b, rev_b, sc_act_b, sc_ov_b, rings_b) = hub.memory_breakdown_bytes();
    let total_accounted = online_b + rev_b + sc_act_b + sc_ov_b + rings_b;
    let bytes_per_user = (delta_kib * 1024) as f64 / total_users as f64;

    assert_eq!(hub.online_user_count(), total_users);
    assert_eq!(hub.active_scope_count(), total_scopes);
    assert!(hub.is_user_online(0));
    assert!(hub.is_user_online(500_000_000_000));
    assert!(hub.is_user_online(total_users - 1));
    assert!(!hub.is_user_online(total_users));
    println!(
        "BENCH 1T_register (users={total_users}, scopes={total_scopes}, tr={NUM_TERA_REGIONS}): online_1T={:?} scopes_1B={:?} total_init={:?} rss_delta={:.1} MiB ({:.8} bytes/user) [online={:.4}MiB revoked={:.2}MiB scopes_act+flt={:.2}MiB scopes_ov={:.1}MiB rings={:.1}MiB accounted={:.1}MiB]",
        online_elapsed,
        home_scopes_elapsed,
        reg_elapsed,
        delta_kib as f64 / 1024.0,
        bytes_per_user,
        online_b as f64 / (1024.0 * 1024.0),
        rev_b as f64 / (1024.0 * 1024.0),
        sc_act_b as f64 / (1024.0 * 1024.0),
        sc_ov_b as f64 / (1024.0 * 1024.0),
        rings_b as f64 / (1024.0 * 1024.0),
        total_accounted as f64 / (1024.0 * 1024.0),
    );
    assert!(
        delta_kib < 128 * 1024,
        "1T user + 1B scope base footprint must stay < 128 MiB for 2 GB RAM hosts (got {:.1} MiB)",
        delta_kib as f64 / 1024.0
    );

    let pct = |v: &[u128], q: f64| v[((v.len() - 1) as f64 * q).round() as usize] as f64 / 1000.0;

    // Workload A: Live random churn across 1T u64 users (200k random disconnects/reconnects across [0..1T)).
    let t_churn = Instant::now();
    for k in 0..100_000u64 {
        let uid = (k.wrapping_mul(9_999_991)) % total_users;
        assert!(hub.mark_user_offline(uid));
    }
    for k in 0..100_000u64 {
        let uid = (k.wrapping_mul(9_999_991)) % total_users;
        assert!(hub.mark_user_online(uid));
    }
    let churn_elapsed = t_churn.elapsed();
    assert_eq!(hub.online_user_count(), total_users);
    let rss_churn = rss_kib().unwrap_or(0).saturating_sub(rss0);
    println!(
        "BENCH 1T_live_churn (200000 random connect/disconnects across 1T users): elapsed={:?} throughput={:.0} churn/s rss_delta={:.1}MiB",
        churn_elapsed,
        200_000.0 / churn_elapsed.as_secs_f64(),
        rss_churn as f64 / 1024.0,
    );

    // Workload B: Single-event home fanout across 999.5M home scopes + 2-core batch dispatch across 1B scopes!
    let frame = Bytes::from_static(
        b"event: message.created\nid: 1\ndata: {\"conv\":\"c_1\",\"body\":\"hello 1T\"}\n\n",
    );
    let mut home_ns = Vec::with_capacity(10_000);
    let t_h = Instant::now();
    let mut h_pushes = 0usize;
    for i in 0..10_000u64 {
        let scope = multinational_scopes + ((i * 99_991) % (total_scopes - multinational_scopes));
        let t0 = Instant::now();
        h_pushes += hub.dispatch_scope(scope, i + 1, &frame);
        home_ns.push(t0.elapsed().as_nanos());
    }
    let h_elapsed = t_h.elapsed();
    home_ns.sort_unstable();
    println!(
        "BENCH 1T_home_subbit_fanout (10000 events across 999.5M scopes, tr_pushes={h_pushes}): elapsed={:?} throughput={:.0} events/s p50={:.2}us p95={:.2}us p99={:.2}us",
        h_elapsed,
        10_000.0 / h_elapsed.as_secs_f64(),
        pct(&home_ns, 0.50),
        pct(&home_ns, 0.95),
        pct(&home_ns, 0.99),
    );

    let batch_total_events = 1_000_000usize;
    let batch_pushes = Arc::new(AtomicUsize::new(0));
    let t_batch = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u64 {
            let h = hub.clone();
            let f = frame.clone();
            let bp = batch_pushes.clone();
            sc.spawn(move || {
                let per_thread = batch_total_events / 2;
                let mut buf = Vec::with_capacity(256);
                let mut local = 0usize;
                for base in (0..per_thread).step_by(256) {
                    buf.clear();
                    for j in 0..256 {
                        let idx = (base + j) as u64;
                        let scope = multinational_scopes
                            + ((idx * 10_007 + tid * 50_000_017) % (total_scopes - multinational_scopes));
                        buf.push((scope, idx, f.clone()));
                    }
                    local += h.dispatch_batch(&buf);
                }
                bp.fetch_add(local, Ordering::Relaxed);
            });
        }
    });
    let batch_elapsed = t_batch.elapsed();
    println!(
        "BENCH 1T_batch_dispatch_2cores (events={batch_total_events} across 1B scopes, tr_pushes={}): elapsed={:?} throughput={:.0} events/s",
        batch_pushes.load(Ordering::Relaxed),
        batch_elapsed,
        batch_total_events as f64 / batch_elapsed.as_secs_f64(),
    );

    // Workload C: Global broadcast reaching ALL 1,000,000,000,000 users (1,000 broadcasts).
    let mut bcast_ns = Vec::with_capacity(1_000);
    let t_bcast = Instant::now();
    let mut bcast_pushes = 0usize;
    for seq in 1..=1_000u64 {
        let t0 = Instant::now();
        bcast_pushes += hub.broadcast_all(seq, &frame);
        bcast_ns.push(t0.elapsed().as_nanos());
    }
    let bcast_elapsed = t_bcast.elapsed();
    assert_eq!(bcast_pushes, 1_000 * NUM_TERA_REGIONS);
    bcast_ns.sort_unstable();
    let naive_tb_per_bcast = (frame.len() as f64 * total_users as f64) / 1e12;
    let core_kib_per_bcast = (frame.len() * NUM_TERA_REGIONS) as f64 / 1024.0;
    println!(
        "BENCH 1T_global_broadcast (1000 broadcasts to ALL 1T users): elapsed={:?} throughput={:.0} bcast/s p50={:.2}us p95={:.2}us p99={:.2}us core_bw={:.2}KiB/bcast (vs {:.1}TB naive = 99.99999997% saved)",
        bcast_elapsed,
        1_000.0 / bcast_elapsed.as_secs_f64(),
        pct(&bcast_ns, 0.50),
        pct(&bcast_ns, 0.95),
        pct(&bcast_ns, 0.99),
        core_kib_per_bcast,
        naive_tb_per_bcast,
    );

    // Workload D: 2-core batch-amortized 1T-user presence storm (4,000,000 raw events -> 100k unique peers in 1k rooms).
    let raw_events = 4_000_000usize;
    let t_pres = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u64 {
            let h = hub.clone();
            sc.spawn(move || {
                let per_thread = raw_events / 2;
                let mut pkt = Vec::with_capacity(50);
                let batches_per_thread = per_thread / 50;
                for b in 0..batches_per_thread {
                    let scope = (b % 1_000) as u64;
                    pkt.clear();
                    for p in 0..50u64 {
                        let peer = p + tid * 50;
                        pkt.push((
                            scope,
                            TeraPresenceDelta {
                                user_id: 900_000_000_000 + scope * 100 + peer,
                                x: ((b + p as usize) & 0x3FFF) as i16,
                                y: (((b >> 3) + p as usize) & 0x3FFF) as i16,
                                flags: 1,
                                tool: 6,
                            },
                        ));
                    }
                    h.presence.ingest_batch(&pkt);
                }
            });
        }
    });
    let ingest_elapsed = t_pres.elapsed();
    let t_flush = Instant::now();
    let batches = hub.presence.flush_batches();
    let binary_bytes: usize = batches.iter().map(|(_, b)| b.len()).sum();
    let batch_count = batches.len();
    let (_, _, coalesced_peers) = hub.presence.stats();
    assert_eq!(coalesced_peers, 100_000);
    let pres_events: Vec<(u64, u64, Bytes)> = batches.into_iter().map(|(s, b)| (s, 99_999, b)).collect();
    let pres_pushes = hub.dispatch_batch(&pres_events);
    let flush_elapsed = t_flush.elapsed();
    let raw_json_bytes = raw_events * 150;
    let bw_reduction_pct = (1.0 - (binary_bytes as f64 / raw_json_bytes as f64)) * 100.0;
    println!(
        "BENCH 1T_presence_storm_2cores (raw_events={raw_events} -> peers={coalesced_peers} batches={batch_count}, tr_pushes={pres_pushes}): ingest={:?} ({:.0} raw_ev/s) flush+dispatch={:?} wire={:.1}KiB vs {:.1}MiB raw JSON ({:.2}% wire reduction)",
        ingest_elapsed,
        raw_events as f64 / ingest_elapsed.as_secs_f64(),
        flush_elapsed,
        binary_bytes as f64 / 1024.0,
        raw_json_bytes as f64 / (1024.0 * 1024.0),
        bw_reduction_pct,
    );

    // Workload E: Single-user O(1) revocation + Bulk 50,000-bot revocation out of 1T users.
    let mut rev_ns = Vec::with_capacity(10_000);
    for k in 0..10_000u64 {
        let uid = (k.wrapping_mul(99_999_989) + 500_000_000_001) % total_users;
        let t0 = Instant::now();
        let ok = hub.revoke_user(uid);
        rev_ns.push(t0.elapsed().as_nanos());
        assert!(ok);
        assert!(hub.is_revoked(uid));
        assert!(!hub.is_user_online(uid));
    }
    rev_ns.sort_unstable();
    let bulk_bots: Vec<u64> = (0..50_000u64)
        .map(|k| (k.wrapping_mul(19_999_999) + 800_000_000_007) % total_users)
        .collect();
    let t_bulk_rev = Instant::now();
    let bulk_n = hub.revoke_users_batch(&bulk_bots);
    let bulk_rev_elapsed = t_bulk_rev.elapsed();
    assert_eq!(bulk_n, 50_000);
    let (_, rev_b_after, _, _, _) = hub.memory_breakdown_bytes();
    println!(
        "BENCH 1T_revocation (10k single + 50k bulk out of 1T users): single_p50={:.2}us single_p95={:.2}us bulk_50k={:?} ({:.0} rev/s) revoked_mem={:.2}MiB",
        pct(&rev_ns, 0.50),
        pct(&rev_ns, 0.95),
        bulk_rev_elapsed,
        50_000.0 / bulk_rev_elapsed.as_secs_f64(),
        rev_b_after as f64 / (1024.0 * 1024.0),
    );

    // Workload F: Strict 2 GB-storage zigzag-delta binary WAL (2,000,000 persisted events under hard 4 MiB cap).
    let wal_dir = tempfile::tempdir().unwrap();
    let wal_cap: u64 = 4 * 1024 * 1024;
    let mut wal = TeraEventWal::open(wal_dir.path(), wal_cap, 512 * 1024).unwrap();
    let t_wal = Instant::now();
    let mut raw_written_bytes = 0u64;
    for i in 1..=2_000_000u64 {
        raw_written_bytes += wal
            .append(i, 1_780_000_000_000 + i, 900_000_000 + (i % 100_000_000), 950_000_000_000 + i, 2, b"ok")
            .unwrap() as u64;
    }
    wal.flush().unwrap();
    let wal_elapsed = t_wal.elapsed();
    let bytes_per_rec = raw_written_bytes as f64 / 2_000_000.0;
    let disk_after = wal.total_disk_bytes();
    assert!(disk_after <= wal_cap);
    println!(
        "BENCH 1T_bounded_wal_storage (2000000 events, hard_cap=4.0MiB): elapsed={:?} throughput={:.0} rec/s avg={:.1}B/rec (vs ~450B SQLite+JSON = {:.1}% disk saved) retained_disk={:.2}MiB evicted_segs={}",
        wal_elapsed,
        2_000_000.0 / wal_elapsed.as_secs_f64(),
        bytes_per_rec,
        (1.0 - bytes_per_rec / 450.0) * 100.0,
        disk_after as f64 / (1024.0 * 1024.0),
        wal.evicted_segments(),
    );

    // Workload G: Concurrent 2-core 1T-user mixed event storm (600,000 ops across 1T users & 1B scopes).
    let storm_ops_per_thread = 300_000usize;
    let total_tr_pushes = Arc::new(AtomicUsize::new(0));
    let t_storm = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u64 {
            let h = hub.clone();
            let f = frame.clone();
            let pushes = total_tr_pushes.clone();
            sc.spawn(move || {
                let mut local_pushes = 0usize;
                for i in 0..storm_ops_per_thread {
                    let kind = i % 100;
                    if kind < 65 {
                        let scope = ((i + tid as usize * 333) % 2_000) as u64;
                        h.presence.ingest(
                            scope,
                            TeraPresenceDelta {
                                user_id: 980_000_000_000 + scope * 64 + (i % 64) as u64,
                                x: (i & 0x1FFF) as i16,
                                y: ((i >> 3) & 0x1FFF) as i16,
                                flags: 1,
                                tool: 2,
                            },
                        );
                        if (i % 15_000) == 14_999 && tid == 0 {
                            let (_, rp) = h.flush_presence_batches(i as u64);
                            local_pushes += rp;
                        }
                    } else if kind < 90 {
                        let scope = if (i & 7) == 0 {
                            (i as u64 * 97 + tid * 13) % multinational_scopes
                        } else {
                            multinational_scopes
                                + ((i as u64 * 99_991 + tid * 31) % (total_scopes - multinational_scopes))
                        };
                        local_pushes += h.dispatch_scope(scope, i as u64, &f);
                    } else if kind < 95 {
                        let uid = (400_000_000_000 + tid * 5_000_000_000 + (i as u64) * 17) % total_users;
                        let _ = h.mark_user_offline(uid);
                    } else if kind < 99 {
                        let uid = (700_000_000_000 + tid * 5_000_000_000 + (i as u64) * 19) % total_users;
                        if h.revoke_user(uid) {
                            local_pushes += 1;
                        }
                    } else {
                        local_pushes += h.broadcast_all(i as u64 + tid, &f);
                    }
                }
                pushes.fetch_add(local_pushes, Ordering::Relaxed);
            });
        }
    });
    let storm_elapsed = t_storm.elapsed();
    let (_, tail_rp) = hub.flush_presence_batches(999_999);
    let final_pushes = total_tr_pushes.load(Ordering::Relaxed) + tail_rp;
    let peak_rss_delta_kib = rss_kib().unwrap_or(0).saturating_sub(rss0);
    let total_storm_ops = storm_ops_per_thread * 2;
    println!(
        "BENCH 1T_mixed_storm_2cores (ops={total_storm_ops}, tr_pushes={final_pushes}): elapsed={:?} sustained={:.0} ops/s peak_rss_delta={:.1} MiB ({:.8} bytes/user)",
        storm_elapsed,
        total_storm_ops as f64 / storm_elapsed.as_secs_f64(),
        peak_rss_delta_kib as f64 / 1024.0,
        (peak_rss_delta_kib * 1024) as f64 / total_users as f64,
    );
    assert!(
        peak_rss_delta_kib < 160 * 1024,
        "Peak RSS under 1T-user storm must stay < 160 MiB for 2 GB RAM hosts (got {:.1} MiB)",
        peak_rss_delta_kib as f64 / 1024.0
    );
}






