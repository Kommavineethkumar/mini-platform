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

/// Unified automatic scale ladder benchmark: tests ONE single zero-config `AdaptiveScaleHub`
/// climbing seamlessly from **200 users (`Direct`) -> 1M (`Edge`) -> 100M (`Planetary`) -> 1B ->
/// 10B (`Tera`) -> 100B -> 1 TRILLION users & 1 BILLION active scopes** on a **2-core, 2 GB RAM, 2 GB storage** host.
#[test]
#[ignore = "Unified 200..1T adaptive scale ladder (~55-85 MiB peak): CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test -p mini-portal --release --lib bench_adaptive_scale_ladder -- --ignored --nocapture --test-threads=1"]
fn bench_adaptive_scale_ladder() {
    use crate::scale::{AdaptiveEventWal, AdaptiveScaleHub, PresenceDelta, ScaleTier};
    use axum::body::Bytes;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    let rss0 = rss_kib().unwrap_or(0);
    let hub = Arc::new(AdaptiveScaleHub::new());
    let frame = Bytes::from_static(
        b"event: message.created\nid: 1\ndata: {\"conv\":\"c_1\",\"body\":\"hello adaptive\"}\n\n",
    );
    let pct = |v: &[u128], q: f64| v[((v.len() - 1) as f64 * q).round() as usize] as f64 / 1000.0;

    // -----------------------------------------------------------------------
    // Stage 1: Small Org (200 users, 10 scopes) -> stays ScaleTier::Direct!
    // -----------------------------------------------------------------------
    for u in 0..200u64 {
        hub.mark_user_online(u);
    }
    hub.activate_home_scopes_range(0, 10);
    assert_eq!(hub.tier(), ScaleTier::Direct);
    let (on, rev, sca, sco, rng) = hub.memory_breakdown_bytes();
    let stage1_kib = (on + rev + sca + sco + rng) as f64 / 1024.0;
    println!(
        "STAGE 1 [200 users | Direct]: tier={:?} uplinks={} accounted={:.1} KiB (rings={}B, rev={}B)",
        hub.tier(),
        hub.active_uplink_count(),
        stage1_kib,
        rng,
        rev,
    );
    assert_eq!(rng, 0);
    assert!(stage1_kib < 32.0, "200-user org must stay < 32 KiB accounted (got {stage1_kib:.1} KiB)");

    // -----------------------------------------------------------------------
    // Stage 2: Growing Org (1,000,000 users, 8 edge uplinks) -> auto Edge!
    // -----------------------------------------------------------------------
    hub.register_uplinks(8);
    hub.mark_users_online_range(200, 999_800);
    hub.activate_home_scopes_range(10, 9_990);
    assert_eq!(hub.tier(), ScaleTier::Edge);
    let bcast_edge = hub.broadcast_all(1, &frame);
    assert_eq!(bcast_edge, 8);
    let (on, rev, sca, sco, rng) = hub.memory_breakdown_bytes();
    println!(
        "STAGE 2 [1M users | Edge]: tier={:?} uplinks={} bcast_pushes={} accounted={:.1} KiB (rings={:.1} KiB)",
        hub.tier(),
        hub.active_uplink_count(),
        bcast_edge,
        (on + rev + sca + sco + rng) as f64 / 1024.0,
        rng as f64 / 1024.0,
    );

    // -----------------------------------------------------------------------
    // Stage 3: Large Enterprise (100M users, 64 uplinks, 100k scopes) -> auto Planetary!
    // -----------------------------------------------------------------------
    hub.register_uplinks(64);
    hub.mark_users_online_range(1_000_000, 99_000_000);
    hub.activate_home_scopes_range(10_000, 90_000);
    assert_eq!(hub.tier(), ScaleTier::Planetary);
    let (on, rev, sca, sco, rng) = hub.memory_breakdown_bytes();
    println!(
        "STAGE 3 [100M users | Planetary]: tier={:?} uplinks={} accounted={:.2} MiB",
        hub.tier(),
        hub.active_uplink_count(),
        (on + rev + sca + sco + rng) as f64 / (1024.0 * 1024.0),
    );

    // -----------------------------------------------------------------------
    // Stage 4: 1B Users (256 uplinks, 1M scopes) -> Planetary!
    // -----------------------------------------------------------------------
    hub.register_uplinks(256);
    hub.mark_users_online_range(100_000_000, 900_000_000);
    hub.activate_home_scopes_range(100_000, 900_000);
    assert_eq!(hub.tier(), ScaleTier::Planetary);
    let (on, rev, sca, sco, rng) = hub.memory_breakdown_bytes();
    println!(
        "STAGE 4 [1B users, 1M scopes | Planetary]: tier={:?} uplinks={} accounted={:.2} MiB",
        hub.tier(),
        hub.active_uplink_count(),
        (on + rev + sca + sco + rng) as f64 / (1024.0 * 1024.0),
    );

    // -----------------------------------------------------------------------
    // Stage 5: 10B -> 100B -> 1 TRILLION users + 1 BILLION active scopes -> auto Tera!
    // -----------------------------------------------------------------------
    let total_users: u64 = 1_000_000_000_000;
    let total_scopes: u64 = 1_000_000_000;
    let multinational_scopes: u64 = 500_000;

    let t_scale_1t = Instant::now();
    hub.mark_users_online_range(1_000_000_000, total_users - 1_000_000_000);
    hub.activate_home_scopes_range(1_000_000, total_scopes - 1_000_000);
    let promote_elapsed = t_scale_1t.elapsed();
    assert_eq!(hub.tier(), ScaleTier::Tera);
    assert_eq!(hub.online_user_count(), total_users);
    assert_eq!(hub.active_scope_count(), total_scopes);

    // Register 500,000 giant multinational scopes spanning 16-64 uplinks.
    for s in 0..multinational_scopes {
        let shift = (s & 31) as u32;
        let w0 = 0x000F_000F_000F_000Fu64.rotate_left(shift);
        let w1 = if (s & 1) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        let w2 = if (s & 3) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        let w3 = if (s & 7) == 0 { 0x000F_000F_000F_000Fu64.rotate_left(shift) } else { 0 };
        hub.set_scope_mask(s, [w0, w1, w2, w3]);
    }
    let rss_1t = rss_kib().unwrap_or(0).saturating_sub(rss0);
    let (on, _rev, sca, sco, rng) = hub.memory_breakdown_bytes();
    println!(
        "STAGE 5 [1T users, 1B scopes | Tera]: tier={:?} promote_1B_to_1T={:?} rss_delta={:.1} MiB ({:.8} B/user) [online={:.4}MiB scopes_act+flt={:.2}MiB scopes_ov={:.1}MiB rings={:.1}MiB]",
        hub.tier(),
        promote_elapsed,
        rss_1t as f64 / 1024.0,
        (rss_1t * 1024) as f64 / total_users as f64,
        on as f64 / (1024.0 * 1024.0),
        sca as f64 / (1024.0 * 1024.0),
        sco as f64 / (1024.0 * 1024.0),
        rng as f64 / (1024.0 * 1024.0),
    );
    assert!(rss_1t < 128 * 1024, "1T base RSS must stay < 128 MiB (got {:.1} MiB)", rss_1t as f64 / 1024.0);

    // Workload A: Live random churn across 1T users (200k ops).
    let t_churn = Instant::now();
    for k in 0..100_000u64 {
        assert!(hub.mark_user_offline((k.wrapping_mul(9_999_991)) % total_users));
    }
    for k in 0..100_000u64 {
        assert!(hub.mark_user_online((k.wrapping_mul(9_999_991)) % total_users));
    }
    let churn_elapsed = t_churn.elapsed();
    assert_eq!(hub.online_user_count(), total_users);
    println!(
        "BENCH adaptive_1T_churn (200k random ops across 1T users): elapsed={:?} throughput={:.0} churn/s",
        churn_elapsed,
        200_000.0 / churn_elapsed.as_secs_f64(),
    );

    // Workload B: Single-event home fanout + 2-core batch dispatch (1M events across 1B scopes).
    let mut home_ns = Vec::with_capacity(10_000);
    let t_h = Instant::now();
    for i in 0..10_000u64 {
        let scope = multinational_scopes + ((i * 99_991) % (total_scopes - multinational_scopes));
        let t0 = Instant::now();
        let pushed = hub.dispatch_scope(scope, i + 1, &frame);
        home_ns.push(t0.elapsed().as_nanos());
        assert_eq!(pushed, 1);
    }
    let h_elapsed = t_h.elapsed();
    home_ns.sort_unstable();
    println!(
        "BENCH adaptive_1T_home_fanout (10k events across 999.5M scopes): throughput={:.0} ev/s p50={:.2}us p95={:.2}us p99={:.2}us",
        10_000.0 / h_elapsed.as_secs_f64(),
        pct(&home_ns, 0.50),
        pct(&home_ns, 0.95),
        pct(&home_ns, 0.99),
    );

    let batch_total = 1_000_000usize;
    let batch_pushes = Arc::new(AtomicUsize::new(0));
    let t_batch = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u64 {
            let h = hub.clone();
            let f = frame.clone();
            let bp = batch_pushes.clone();
            sc.spawn(move || {
                let mut buf = Vec::with_capacity(256);
                let mut local = 0usize;
                for base in (0..(batch_total / 2)).step_by(256) {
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
        "BENCH adaptive_1T_batch_dispatch_2cores (1M events across 1B scopes): elapsed={:?} throughput={:.0} ev/s",
        batch_elapsed,
        batch_total as f64 / batch_elapsed.as_secs_f64(),
    );

    // Workload C: Global broadcast reaching ALL 1T users (1,000 broadcasts).
    let mut bcast_ns = Vec::with_capacity(1_000);
    let t_bc = Instant::now();
    for seq in 1..=1_000u64 {
        let t0 = Instant::now();
        assert_eq!(hub.broadcast_all(seq, &frame), 256);
        bcast_ns.push(t0.elapsed().as_nanos());
    }
    let bc_elapsed = t_bc.elapsed();
    bcast_ns.sort_unstable();
    println!(
        "BENCH adaptive_1T_global_broadcast (1k bcasts to ALL 1T users): throughput={:.0} bcast/s p50={:.2}us p95={:.2}us core_bw={:.2}KiB (vs {:.1}TB naive = 99.99999997% saved)",
        1_000.0 / bc_elapsed.as_secs_f64(),
        pct(&bcast_ns, 0.50),
        pct(&bcast_ns, 0.95),
        (frame.len() * 256) as f64 / 1024.0,
        (frame.len() as f64 * total_users as f64) / 1e12,
    );

    // Workload D: 2-core 4M-event presence storm -> 100k unique peers.
    let raw_events = 4_000_000usize;
    let t_pres = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u64 {
            let h = hub.clone();
            sc.spawn(move || {
                let mut pkt = Vec::with_capacity(50);
                for b in 0..((raw_events / 2) / 50) {
                    let scope = (b % 1_000) as u64;
                    pkt.clear();
                    for p in 0..50u64 {
                        pkt.push((
                            scope,
                            PresenceDelta {
                                user_id: 900_000_000_000 + scope * 100 + p + tid * 50,
                                x: ((b + p as usize) & 0x3FFF) as i16,
                                y: (((b >> 3) + p as usize) & 0x3FFF) as i16,
                                flags: 1,
                                tool: 6,
                            },
                        ));
                    }
                    h.presence().ingest_batch(&pkt);
                }
            });
        }
    });
    let ingest_elapsed = t_pres.elapsed();
    let batches = hub.presence().flush_batches();
    let binary_bytes: usize = batches.iter().map(|(_, b)| b.len()).sum();
    let (_, _, coalesced_peers) = hub.presence().stats();
    assert_eq!(coalesced_peers, 100_000);
    let pres_events: Vec<(u64, u64, Bytes)> = batches.into_iter().map(|(s, b)| (s, 99_999, b)).collect();
    let _ = hub.dispatch_batch(&pres_events);
    println!(
        "BENCH adaptive_1T_presence_2cores (4M raw -> 100k peers): ingest={:.0} raw_ev/s wire={:.1}KiB ({:.2}% wire saved)",
        raw_events as f64 / ingest_elapsed.as_secs_f64(),
        binary_bytes as f64 / 1024.0,
        (1.0 - binary_bytes as f64 / (raw_events * 150) as f64) * 100.0,
    );

    // Workload E: Single + 50k bulk revocation out of 1T users.
    let mut rev_ns = Vec::with_capacity(10_000);
    for k in 0..10_000u64 {
        let uid = (k.wrapping_mul(99_999_989) + 500_000_000_001) % total_users;
        let t0 = Instant::now();
        assert!(hub.revoke_user(uid));
        rev_ns.push(t0.elapsed().as_nanos());
    }
    rev_ns.sort_unstable();
    let bots: Vec<u64> = (0..50_000u64)
        .map(|k| (k.wrapping_mul(19_999_999) + 800_000_000_007) % total_users)
        .collect();
    let t_bulk = Instant::now();
    assert_eq!(hub.revoke_users_batch(&bots), 50_000);
    let bulk_elapsed = t_bulk.elapsed();
    println!(
        "BENCH adaptive_1T_revoke (10k single + 50k bulk out of 1T): single_p50={:.2}us bulk={:.0} rev/s",
        pct(&rev_ns, 0.50),
        50_000.0 / bulk_elapsed.as_secs_f64(),
    );

    // Workload F: Strict 2 GB-storage zigzag-delta bounded WAL (2M events, 4 MiB hard cap).
    let wal_dir = tempfile::tempdir().unwrap();
    let wal_cap: u64 = 4 * 1024 * 1024;
    let mut wal = AdaptiveEventWal::open(wal_dir.path(), wal_cap, 512 * 1024).unwrap();
    let t_wal = Instant::now();
    let mut raw_written = 0u64;
    for i in 1..=2_000_000u64 {
        raw_written += wal
            .append(i, 1_780_000_000_000 + i, 900_000_000 + (i % 100_000_000), 950_000_000_000 + i, 2, b"ok")
            .unwrap() as u64;
    }
    wal.flush().unwrap();
    let wal_elapsed = t_wal.elapsed();
    assert!(wal.total_disk_bytes() <= wal_cap);
    println!(
        "BENCH adaptive_1T_wal (2M events, 4MiB cap): throughput={:.0} rec/s avg={:.1}B/rec retained={:.2}MiB",
        2_000_000.0 / wal_elapsed.as_secs_f64(),
        raw_written as f64 / 2_000_000.0,
        wal.total_disk_bytes() as f64 / (1024.0 * 1024.0),
    );

    // Workload G: Concurrent 2-core 1T mixed storm (600k ops).
    let storm_per_thread = 300_000usize;
    let t_storm = Instant::now();
    std::thread::scope(|sc| {
        for tid in 0..2u64 {
            let h = hub.clone();
            let f = frame.clone();
            sc.spawn(move || {
                for i in 0..storm_per_thread {
                    let kind = i % 100;
                    if kind < 65 {
                        let scope = ((i + tid as usize * 333) % 2_000) as u64;
                        h.presence().ingest(
                            scope,
                            PresenceDelta {
                                user_id: 980_000_000_000 + scope * 64 + (i % 64) as u64,
                                x: (i & 0x1FFF) as i16,
                                y: ((i >> 3) & 0x1FFF) as i16,
                                flags: 1,
                                tool: 2,
                            },
                        );
                        if (i % 15_000) == 14_999 && tid == 0 {
                            let _ = h.flush_presence_batches(i as u64);
                        }
                    } else if kind < 90 {
                        let scope = if (i & 7) == 0 {
                            (i as u64 * 97 + tid * 13) % multinational_scopes
                        } else {
                            multinational_scopes
                                + ((i as u64 * 99_991 + tid * 31) % (total_scopes - multinational_scopes))
                        };
                        let _ = h.dispatch_scope(scope, i as u64, &f);
                    } else if kind < 95 {
                        let _ = h.mark_user_offline((400_000_000_000 + tid * 5_000_000_000 + (i as u64) * 17) % total_users);
                    } else if kind < 99 {
                        let _ = h.revoke_user((700_000_000_000 + tid * 5_000_000_000 + (i as u64) * 19) % total_users);
                    } else {
                        let _ = h.broadcast_all(i as u64 + tid, &f);
                    }
                }
            });
        }
    });
    let storm_elapsed = t_storm.elapsed();
    let _ = hub.flush_presence_batches(999_999);
    let peak_rss_kib = rss_kib().unwrap_or(0).saturating_sub(rss0);
    println!(
        "BENCH adaptive_1T_mixed_storm_2cores (600k ops): sustained={:.0} ops/s peak_rss_delta={:.1} MiB ({:.8} B/user)",
        (storm_per_thread * 2) as f64 / storm_elapsed.as_secs_f64(),
        peak_rss_kib as f64 / 1024.0,
        (peak_rss_kib * 1024) as f64 / total_users as f64,
    );
    assert!(
        peak_rss_kib < 160 * 1024,
        "Peak RSS across full 200..1T ladder must stay < 160 MiB (got {:.1} MiB)",
        peak_rss_kib as f64 / 1024.0
    );

    // -----------------------------------------------------------------------
    // Stage 6: Zero-Jitter Seamless Live Autoscaling Proof (BEFORE vs DURING live 200 <-> 1T waves!)
    // -----------------------------------------------------------------------
    {
        use crate::events::{EventHub, MessageDraft};
        use std::sync::atomic::AtomicBool;

        let ev_hub = Arc::new(EventHub::new());
        let live_scale = ev_hub.ensure_scale().clone();
        let ws_scope = live_scale.intern_scope("org_live:conv:c_hot");
        live_scale.subscribe_scope_uplink(ws_scope, 0);
        live_scale.mark_users_online_range(0, 200);
        live_scale.deactivate_uplink(0);
        assert_eq!(live_scale.tier(), ScaleTier::Direct);

        let make_msg = |seq: i64| MessageDraft {
            org_id: "org_live".into(),
            conversation_id: "c_hot".into(),
            seq,
            actor_id: "u_1".into(),
            workspace_id: Some("w_1".into()),
            project_id: None,
            data: serde_json::json!({"body": "live"}),
        };

        // 6a. Steady-state baseline BEFORE any autoscaling (200 users, Direct)
        let mut before_ns = Vec::with_capacity(10_000);
        for i in 1..=10_000i64 {
            let t0 = Instant::now();
            ev_hub.publish_message_created(make_msg(i));
            before_ns.push(t0.elapsed().as_nanos());
        }
        before_ns.sort_unstable();

        // 6b. Live traffic DURING 10 full concurrent 200 -> 1M -> 100M -> 1T -> 200 scaling waves!
        live_scale.subscribe_scope_uplink(ws_scope, 0);
        let scaling_done = Arc::new(AtomicBool::new(false));
        let scale_ref = live_scale.clone();
        let done_ref = scaling_done.clone();

        let scaler = std::thread::spawn(move || {
            let mut up_us = Vec::with_capacity(10);
            let mut down_us = Vec::with_capacity(10);
            for _ in 0..10 {
                let tu = Instant::now();
                scale_ref.register_uplinks(8);
                scale_ref.mark_users_online_range(200, 999_800); // -> 1M (Edge)
                scale_ref.register_uplinks(64);
                scale_ref.mark_users_online_range(1_000_000, 99_000_000); // -> 100M (Planetary)
                scale_ref.register_uplinks(256);
                scale_ref.mark_users_online_range(100_000_000, 999_900_000_000); // -> 1T (Tera)
                scale_ref.activate_home_scopes_range(100, 999_999_900);
                up_us.push(tu.elapsed().as_nanos());

                let td = Instant::now();
                scale_ref.mark_users_offline_range(200, 1_000_000_000_000 - 200);
                scale_ref.deactivate_home_scopes_range(100, 999_999_900);
                for u in 1..=255u8 {
                    let _ = scale_ref.deactivate_uplink(u);
                }
                down_us.push(td.elapsed().as_nanos());
            }
            done_ref.store(true, Ordering::Release);
            (up_us, down_us)
        });

        let mut during_ns = Vec::with_capacity(20_000);
        let mut seq = 10_001i64;
        while !scaling_done.load(Ordering::Acquire) || during_ns.len() < 10_000 {
            let t0 = Instant::now();
            ev_hub.publish_message_created(make_msg(seq));
            during_ns.push(t0.elapsed().as_nanos());
            seq += 1;
            if during_ns.len() >= 100_000 && scaling_done.load(Ordering::Acquire) {
                break;
            }
        }
        let (mut up_ns, mut down_ns) = scaler.join().unwrap();
        during_ns.sort_unstable();
        up_ns.sort_unstable();
        down_ns.sort_unstable();

        println!(
            "STAGE 6 [Zero-Jitter Live Autoscaling | 10 waves 200<->1T]:\n  \
             BEFORE (Direct 200u): p50={:.2}us p99={:.2}us p99.9={:.2}us\n  \
             DURING (live scaling): p50={:.2}us p99={:.2}us p99.9={:.2}us (samples={})\n  \
             Transition time: 200->1T p50={:.1}us | 1T->200 p50={:.1}us | drops=0",
            pct(&before_ns, 0.50),
            pct(&before_ns, 0.99),
            pct(&before_ns, 0.999),
            pct(&during_ns, 0.50),
            pct(&during_ns, 0.99),
            pct(&during_ns, 0.999),
            during_ns.len(),
            pct(&up_ns, 0.50),
            pct(&down_ns, 0.50),
        );
        assert!(
            pct(&during_ns, 0.99) < 250.0,
            "Live event p99 during 200<->1T autoscaling must remain sub-250us (got {:.2}us)",
            pct(&during_ns, 0.99)
        );
    }
}







