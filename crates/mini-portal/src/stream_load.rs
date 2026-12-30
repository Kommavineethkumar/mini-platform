//! Disposable loopback Portal with a real SQLite store and one authenticated SSE socket per person.
//! MINI_PORTAL_LOAD_CLIENTS=2000 cargo test -p mini-portal --lib stream_load:: -- --ignored --nocapture
mod teams;

use crate::{
    model::MemberScope,
    perf_bench,
    service::{collab, orgs},
    PortalConfig,
};
use futures_util::{stream, StreamExt};
use serde_json::json;
use std::{
    net::SocketAddr,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpStream,
};

type Feed = BufReader<TcpStream>;

async fn event(feed: &mut Feed) -> (String, Option<u64>) {
    let (kind, id, _) = frame(feed).await;
    (kind, id)
}

async fn receive_round(feed: &mut Feed, person: usize, members: usize, head: u64, started: Instant) -> u128 {
    if person < members {
        assert_eq!(event(feed).await, ("message.created".into(), Some(head - 1)));
    }
    // Nonmembers must never receive the private message, including on replay.
    assert_eq!(event(feed).await, ("collab.ops".into(), Some(head)), "person {person}");
    started.elapsed().as_millis()
}

async fn frame(feed: &mut Feed) -> (String, Option<u64>, String) {
    let mut data = String::new();
    let mut kind = String::new();
    let mut id = None;
    let mut line = String::new();
    loop {
        line.clear();
        assert_ne!(
            feed.read_line(&mut line).await.unwrap(),
            0,
            "SSE closed before expected event"
        );
        let line = line.trim_end();
        if let Some(v) = line.strip_prefix("event: ") {
            kind = v.to_owned();
        }
        if let Some(v) = line.strip_prefix("id: ") {
            id = Some(v.parse().unwrap());
        }
        if let Some(v) = line.strip_prefix("data: ") {
            data = v.to_owned();
        }
        if line.is_empty() && !kind.is_empty() {
            return (kind, id, data);
        }
    }
}

async fn connect(addr: SocketAddr, token: &str, cursor: Option<u64>) -> Feed {
    let mut sock = TcpStream::connect(addr).await.unwrap();
    let resume = cursor
        .map(|seq| format!("Last-Event-ID: {seq}\r\n"))
        .unwrap_or_default();
    // HTTP/1.0 provides a close-delimited body so the test reads SSE directly without a chunk decoder.
    sock.write_all(format!("GET /portal/v1/orgs/o/events HTTP/1.0\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\nAccept: text/event-stream\r\n{resume}\r\n").as_bytes()).await.unwrap();
    let mut feed = BufReader::new(sock);
    let mut status = String::new();
    feed.read_line(&mut status).await.unwrap();
    assert!(status.contains(" 200 "), "{status}");
    assert_eq!(event(&mut feed).await.0, "ready");
    feed
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn collaboration_smoke() {
    tokio::time::timeout(Duration::from_secs(30), exercise(24, 3, Duration::ZERO))
        .await
        .expect("Portal smoke test timed out");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "opens thousands of sockets on the local test host"]
async fn live_and_resumed_collaboration() {
    let n = std::env::var("MINI_PORTAL_LOAD_CLIENTS").map_or(2000, |v| v.parse::<usize>().unwrap());
    assert!((16..=5000).contains(&n));
    let rounds =
        std::env::var("MINI_PORTAL_LOAD_ROUNDS").map_or(3, |v| v.parse::<usize>().unwrap());
    assert!((3..=1000).contains(&rounds));
    let pause = std::env::var("MINI_PORTAL_LOAD_PAUSE_MS").map_or(0, |v| v.parse::<u64>().unwrap());
    assert!(pause <= 5000);
    let pause = Duration::from_millis(pause);
    tokio::time::timeout(
        Duration::from_secs(180 + rounds as u64) + pause * rounds as u32,
        exercise(n, rounds, pause),
    )
    .await
    .expect("Portal load timed out");
}

async fn exercise(n: usize, rounds: usize, pause: Duration) {
    let members = (n / 2).min(192);
    let mut w = perf_bench::world(n, members).await;
    let portal = crate::serve(PortalConfig {
        data_dir: w.path.parent().unwrap().to_owned(),
        listen: "127.0.0.1:0".parse().unwrap(),
        public_url: None,
        seed_demo: false,
        closed: Some(true),
        seed_packages: vec![],
        federation: Some(false),
        federation_insecure_local: Some(false),
        shared_bots: Some(false),
    })
    .await
    .unwrap();
    w.store = portal.state().store.clone();
    let owner = w.users[0].clone();
    let ws = w
        .store
        .write(move |tx| {
            let ws = orgs::create_workspace(tx, &owner, "acme", "Load", None)?;
            for i in 1..n {
                tx.set_scope_member(MemberScope::Workspace, &ws.id, &format!("u{i}"), "member")?;
            }
            Ok(ws.id)
        })
        .await
        .unwrap();
    let addr = portal.addr();
    let start = Instant::now();
    let mut feeds: Vec<_> = stream::iter(w.tokens.iter().map(|t| connect(addr, t, None)))
        .buffered(64)
        .collect()
        .await;
    eprintln!(
        "ready users={n} sockets={} elapsed_ms={}",
        feeds.len(),
        start.elapsed().as_millis()
    );
    for round in 0..rounds {
        if round > 0 && !pause.is_zero() {
            tokio::time::sleep(pause).await;
        }
        let cursor = w.store.events().head("o");
        // Rotate through ten cohorts, including identities outside the private channel.
        let cohort = (round / 3) % 10;
        let first = n * cohort / 10;
        let last = if round % 3 == 1 {
            n * (cohort + 1) / 10
        } else {
            first
        };
        let resume = last - first;
        // Model an abrupt disconnect. Thousands of graceful closes on one loopback
        // address otherwise exhaust the load generator's ephemeral ports in TIME_WAIT.
        for feed in feeds.drain(first..last) {
            feed.get_ref().set_zero_linger().unwrap();
        }
        let started = Instant::now();
        perf_bench::send(&w, round % members, "channel-only").await;
        let channel_ms = started.elapsed().as_millis();
        let user = w.users[n - 1 - round % n].clone();
        let room = collab::RoomPath {
            org: "o".into(),
            scope_kind: "workspace".into(),
            scope_id: ws.clone(),
            app_id: "dev.mini.teamboard".into(),
            room: "load".into(),
        };
        let input = collab::OpsIn {
            session: Some(format!("writer{round}")),
            ops: vec![json!({"op":"set","id":format!("card{round}"),"value":{"round":round}})],
        };
        w.store
            .write_after_commit(
                move |tx| collab::send(tx, &user, &room, input),
                |hub, (_, draft)| hub.publish_collab_ops(draft.expect("committed room op")),
            )
            .await
            .unwrap();
        let head = w.store.events().head("o");
        assert_eq!(head, cursor + 2);
        let room_ms = started.elapsed().as_millis() - channel_ms;
        // Read live sockets while the disconnected cohort rejoins. Waiting for the
        // slowest reconnect before polling any socket inflates every live percentile.
        let live = stream::iter(feeds.iter_mut().enumerate().map(|(i, feed)| {
            let person = if i < first { i } else { i + resume };
            receive_round(feed, person, members, head, started)
        }))
        .buffer_unordered(n)
        .collect::<Vec<_>>();
        let replay = stream::iter(w.tokens[first..last].iter().enumerate().map(|(i, token)| async move {
            let mut feed = connect(addr, token, Some(cursor)).await;
            let elapsed = receive_round(&mut feed, first + i, members, head, started).await;
            (feed, elapsed)
        }))
        .buffered(32)
        .collect::<Vec<_>>();
        let (mut times, rejoined) = tokio::join!(live, replay);
        let mut resumed: Vec<_> = rejoined.iter().map(|(_, elapsed)| *elapsed).collect();
        feeds.splice(first..first, rejoined.into_iter().map(|(feed, _)| feed));
        times.sort_unstable();
        resumed.sort_unstable();
        let live_p95 = times[times.len() * 95 / 100];
        let replay_p95 = resumed.get(resume * 95 / 100).copied().unwrap_or_default();
        let reconnect_ms = resumed.last().copied().unwrap_or_default().saturating_sub(channel_ms + room_ms);
        times.extend(resumed);
        times.sort_unstable();
        eprintln!(
            "round={round} room={n} channel={members} resumed={resume} p50_ms={} p95_ms={} max_ms={} channel_ms={channel_ms} room_ms={room_ms} reconnect_ms={reconnect_ms} live_p95_ms={live_p95} replay_p95_ms={replay_p95}",
            times[n / 2], times[n * 95 / 100], times[n - 1]
        );
    }
    assert!(w.store.events().stats().buffered_events <= crate::events::REPLAY_CAPACITY);
    // Race every identity for the same unclaimed card. Exactly one wins. All other
    // clients must see that same winner in the conflict receipt and the event stream.
    let started = Instant::now();
    let cursor = w.store.events().head("o");
    let url = format!(
        "{}/orgs/o/collab/workspace/{ws}/dev.mini.teamboard/load/ops",
        portal.api_url()
    );
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .timeout_global(Some(Duration::from_secs(12)))
        .build()
        .into();
    let responses: Vec<_> = stream::iter(w.tokens.iter().enumerate().map(|(i, token)| {
        let (agent, url, auth) = (agent.clone(), url.clone(), format!("Bearer {token}"));
        async move {
            tokio::task::spawn_blocking(move || {
                let body = json!({"session":format!("s{i}"),"ops":[{"op":"set","id":"claim","value":i,"ifSeq":0}]});
                let result: serde_json::Value = agent.post(url).header("Authorization",auth).send_json(body)
                    .unwrap().body_mut().read_json().unwrap();
                assert_eq!(result["head"], rounds + 1);
                if result["applied"].as_array().unwrap().is_empty() {
                    assert_eq!(result["rejected"][0]["code"], "conflict");
                    (false, result["rejected"][0]["current"]["value"].as_u64().unwrap())
                } else {
                    assert_eq!(result["applied"][0]["seq"], rounds + 1);
                    (true,i as u64)
                }
            }).await.unwrap()
        }
    })).buffer_unordered(32).collect().await;
    assert_eq!(responses.iter().filter(|r| r.0).count(), 1);
    assert!(responses.iter().all(|r| r.1 == responses[0].1));
    assert_eq!(w.store.events().head("o"), cursor + 1);
    for feed in &mut feeds {
        let (kind, id, data) = frame(feed).await;
        assert_eq!((kind, id), ("collab.ops".into(), Some(cursor + 1)));
        let payload: serde_json::Value = serde_json::from_str(&data).unwrap();
        assert_eq!(payload["data"]["ops"][0]["value"], responses[0].1);
    }
    eprintln!(
        "claim writers={n} concurrent=32 winners=1 conflicts={} elapsed_ms={}",
        n - 1,
        started.elapsed().as_millis()
    );
    // Revoke workspace access after every feed has cached permission. User 1
    // still belongs to the org channel: its next message fences the hidden edit.
    let owner = w.users[0].clone();
    let before = w.store.events().head("o");
    w.store
        .write(move |tx| orgs::remove_scope_member(tx, &owner, MemberScope::Workspace, &ws, "u1", None))
        .await
        .unwrap();
    let auth = format!("Bearer {}", w.tokens[0]);
    tokio::task::spawn_blocking(move || {
        let body = json!({"ops":[{"op":"set","id":"after-revoke","value":"members only"}]});
        let result: serde_json::Value = agent
            .post(url)
            .header("Authorization", auth)
            .send_json(body)
            .unwrap()
            .body_mut()
            .read_json()
            .unwrap();
        assert_eq!(result["head"], rounds + 2);
    })
    .await
    .unwrap();
    perf_bench::send(&w, 0, "still-in-channel").await;
    let end = w.store.events().head("o");
    let mut replay = connect(addr, &w.tokens[1], Some(before)).await;
    for feed in [&mut feeds[1], &mut replay] {
        assert_eq!(event(feed).await.0, "org.tree_changed");
        assert_eq!(event(feed).await, ("message.created".into(), Some(end)));
    }
    assert_eq!(event(&mut feeds[0]).await.0, "workspace.members");
    assert_eq!(event(&mut feeds[0]).await.0, "org.tree_changed");
    assert_eq!(
        event(&mut feeds[0]).await,
        ("collab.ops".into(), Some(end - 1))
    );
    drop(replay);
    drop(feeds);
    portal.shutdown().await;
}

#[tokio::test]
async fn failed_replay_requires_resync_instead_of_silently_skipping_messages() {
    let w = perf_bench::world(2, 2).await;
    let cursor = w.store.events().head("o");
    perf_bench::send(&w, 0, "must be recovered").await;
    let user = w.users[1].clone();
    // Break the visibility lookup only in this disposable fixture.
    let db = rusqlite::Connection::open(&w.path).unwrap();
    db.execute_batch("ALTER TABLE conversations RENAME TO unavailable")
        .unwrap();
    let stream = crate::events::stream(
        w.store.clone(),
        user.clone(),
        "o".into(),
        w.tokens[1].clone(),
        Some(cursor),
    )
    .await;
    tokio::pin!(stream);
    let ready = stream.next().await.unwrap().unwrap();
    assert!(std::str::from_utf8(&ready)
        .unwrap()
        .contains("\"resync\":true"));
    let frame = stream.next().await.unwrap().unwrap();
    assert!(frame.starts_with(b"event: resync\n"));
    assert!(
        crate::events::poll(&w.store, user.clone(), "o".into(), cursor, 10)
            .await
            .is_err()
    );
    db.execute_batch("ALTER TABLE unavailable RENAME TO conversations")
        .unwrap();
    let recovered = crate::events::poll(&w.store, user, "o".into(), cursor, 10)
        .await
        .unwrap();
    assert_eq!(recovered["events"].as_array().unwrap().len(), 1);

    // What this person may hear could not be read either when the stream opened. It is read again, so it is a live one.
    perf_bench::send(&w, 0, "after it").await;
    let live = tokio::time::timeout(Duration::from_secs(5), stream.next()).await.expect("the stream stays silent").unwrap().unwrap();
    assert!(live.starts_with(b"event: message.created\n"), "{live:?}");
}

#[tokio::test]
async fn a_lagged_reader_can_resume_after_a_failed_permission_check() {
    let w = perf_bench::world(2, 2).await;
    w.store
        .write(|tx| {
            tx.insert_workspace(&crate::model::Workspace {
                id: "ws".into(),
                org_id: "o".into(),
                slug: "ws".into(),
                name: "WS".into(),
                created_at: 1,
                created_by: "u0".into(),
                description: String::new(),
                lead_user_id: None,
            })?;
            tx.set_scope_member(crate::model::MemberScope::Workspace, "ws", "u1", "member")?;
            Ok(())
        })
        .await
        .unwrap();
    let cursor = w.store.events().head("o");
    let subscribe = |since| {
        crate::events::stream(
            w.store.clone(),
            w.users[1].clone(),
            "o".into(),
            w.tokens[1].clone(),
            since,
        )
    };
    let live = subscribe(None).await;
    tokio::pin!(live);
    assert!(live
        .next()
        .await
        .unwrap()
        .unwrap()
        .starts_with(b"event: ready"));
    perf_bench::send(&w, 0, "missed during lag").await;
    // Overflow the live channel without pushing the message out of the replay log. Only durable
    // frames can lag a reader: presence goes to a newest-wins ring that never marks it lagged.
    let overflow = crate::events::CONN_QUEUE_CAPACITY * 2;
    assert!(overflow < crate::events::REPLAY_CAPACITY);
    for _ in 0..overflow {
        w.store
            .events()
            .publish_collab_ops(crate::events::CollabDraft {
                only: None,
                org_id: "o".into(),
                actor_id: "u0".into(),
                workspace_id: "ws".into(),
                project_id: None,
                target_id: "dev.mini.canvas/load".into(),
                data: json!({}),
            });
    }
    let db = rusqlite::Connection::open(&w.path).unwrap();
    db.execute_batch("ALTER TABLE conversations RENAME TO unavailable")
        .unwrap();
    assert!(tokio::time::timeout(Duration::from_secs(5), live.next())
        .await
        .unwrap()
        .is_none());
    db.execute_batch("ALTER TABLE unavailable RENAME TO conversations")
        .unwrap();
    let resumed = subscribe(Some(cursor)).await;
    tokio::pin!(resumed);
    assert!(resumed
        .next()
        .await
        .unwrap()
        .unwrap()
        .starts_with(b"event: ready"));
    let next = tokio::time::timeout(Duration::from_secs(5), resumed.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(next.starts_with(format!("event: message.created\nid: {}\n", cursor + 1).as_bytes()));
}

#[tokio::test]
async fn logout_during_replay_stops_the_remaining_frames() {
    let w = perf_bench::world(2, 2).await;
    let cursor = w.store.events().head("o");
    perf_bench::send(&w, 0, "first").await;
    perf_bench::send(&w, 0, "second").await;
    let frames = crate::events::stream(
        w.store.clone(),
        w.users[1].clone(),
        "o".into(),
        w.tokens[1].clone(),
        Some(cursor),
    )
    .await;
    tokio::pin!(frames);
    assert!(frames
        .next()
        .await
        .unwrap()
        .unwrap()
        .starts_with(b"event: ready"));
    assert!(frames
        .next()
        .await
        .unwrap()
        .unwrap()
        .starts_with(b"event: message.created"));
    w.store.write(|tx| tx.delete_token("tok1")).await.unwrap();
    assert!(tokio::time::timeout(Duration::from_secs(3), frames.next())
        .await
        .unwrap()
        .is_none());
}

#[tokio::test]
async fn channel_removal_during_replay_hides_the_remaining_messages() {
    let w = perf_bench::world(2, 2).await;
    let cursor = w.store.events().head("o");
    w.store.events().set_keepalive(Duration::from_millis(100));
    perf_bench::send(&w, 0, "before removal").await;
    perf_bench::send(&w, 0, "queued").await;
    let frames = crate::events::stream(
        w.store.clone(),
        w.users[1].clone(),
        "o".into(),
        w.tokens[1].clone(),
        Some(cursor),
    )
    .await;
    tokio::pin!(frames);
    assert!(frames
        .next()
        .await
        .unwrap()
        .unwrap()
        .starts_with(b"event: ready"));
    assert!(frames
        .next()
        .await
        .unwrap()
        .unwrap()
        .starts_with(b"event: message.created"));
    let conv = w.conv.clone();
    let person = crate::model::Address::User {
        id: "u1".into(),
        host: None,
    };
    assert!(w
        .store
        .write(move |tx| tx.conversation_remove_member(&conv, &person))
        .await
        .unwrap());
    // The org stream stays open. Its next frame must be a heartbeat, not the queued message.
    let next = tokio::time::timeout(Duration::from_secs(3), frames.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(next.starts_with(b": keepalive"));
}

#[tokio::test]
async fn replay_without_access_changes_does_not_enqueue_a_read_per_message() {
    let w = perf_bench::world(2, 2).await;
    let cursor = w.store.events().head("o");
    for i in 0..32 {
        perf_bench::send(&w, 0, &format!("history {i}")).await;
    }
    let before = w.store.read_count();
    let frames = crate::events::stream(
        w.store.clone(),
        w.users[1].clone(),
        "o".into(),
        w.tokens[1].clone(),
        Some(cursor),
    )
    .await;
    tokio::pin!(frames);
    assert!(frames
        .next()
        .await
        .unwrap()
        .unwrap()
        .starts_with(b"event: ready"));
    for seq in cursor + 1..=cursor + 32 {
        let next = tokio::time::timeout(Duration::from_secs(3), frames.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(next.starts_with(format!("event: message.created\nid: {seq}\n").as_bytes()));
    }
    let reads = w.store.read_count() - before;
    assert!(
        reads <= 2,
        "expected a replay batch and a token read, got {reads}"
    );
}

/// Somebody is added to a conversation while their stream is reading what they may hear (an admin's change makes every stream
/// read it again, and a stream that opens reads it first). What it read is older than the addition, and must not undo it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn who_is_added_while_their_stream_reads_its_scopes_hears_the_conversation() {
    use crate::service::messages;
    let w = perf_bench::world_of(3, 2, "mail").await;
    let (conv, u0) = (w.conv.clone(), w.users[0].clone());
    let stream = crate::events::stream(w.store.clone(), w.users[2].clone(), "o".into(), w.tokens[2].clone(), None).await;
    tokio::pin!(stream);
    assert!(stream.next().await.unwrap().unwrap().starts_with(b"event: ready"));
    w.store.events().apply_membership_deltas(&[], true);
    // The first poll sends the read off; its answer waits until the stream is polled again.
    let waits = std::future::poll_fn(|cx| std::task::Poll::Ready(stream.poll_next_unpin(cx).is_pending())).await;
    assert!(waits);
    tokio::time::sleep(Duration::from_millis(200)).await;
    let add: messages::MembersIn = serde_json::from_value(json!({"add": ["user:u2"]})).unwrap();
    w.store
        .write(move |tx| messages::members(tx, &u0, "acme", &conv, add, &crate::federation::FedCtx::off()))
        .await
        .unwrap();
    // The stream puts what it read in place before the message is sent.
    let _ = tokio::time::timeout(Duration::from_millis(300), stream.next()).await;
    let cursor = w.store.events().head("o");
    perf_bench::send(&w, 0, "Welcome").await;
    let heard = async {
        loop {
            let frame = stream.next().await.unwrap().unwrap();
            if frame.starts_with(b"event: message.created") && String::from_utf8_lossy(&frame).contains(&format!("id: {}\n", cursor + 1)) {
                break;
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(5), heard).await.expect("the new member hears the conversation");
}
