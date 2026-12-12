use super::{collab, json, orgs, perf_bench, stream, Duration, Instant, MemberScope, StreamExt};

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "5000 simultaneous session rechecks after one logout"]
async fn logout_under_load() {
    const PEOPLE: usize = 5000;
    let w = perf_bench::world(PEOPLE, 2).await;
    w.store.events().set_keepalive(Duration::from_millis(50));
    let mut feeds = Vec::new();
    for i in 0..PEOPLE {
        let mut feed = crate::events::stream(
            w.store.clone(),
            w.users[i].clone(),
            "o".into(),
            w.tokens[i].clone(),
            None,
        )
        .await
        .boxed();
        assert!(feed
            .next()
            .await
            .unwrap()
            .unwrap()
            .starts_with(b"event: ready"));
        feeds.push(feed);
    }
    tokio::time::sleep(Duration::from_millis(60)).await;
    stream::iter(feeds.iter_mut())
        .for_each_concurrent(128, |feed| async move {
            assert!(feed
                .next()
                .await
                .unwrap()
                .unwrap()
                .starts_with(b": keepalive"));
        })
        .await;
    w.store.write(|tx| tx.delete_token("tok1")).await.unwrap();
    tokio::time::sleep(Duration::from_millis(60)).await;
    let start = Instant::now();
    let closed = stream::iter(
        feeds
            .into_iter()
            .enumerate()
            .map(|(i, mut feed)| async move {
                match feed.next().await {
                    None => Some(i),
                    Some(frame) => {
                        assert!(frame.unwrap().starts_with(b": keepalive"));
                        None
                    }
                }
            }),
    )
    .buffer_unordered(PEOPLE)
    .filter_map(std::future::ready)
    .collect::<Vec<_>>();
    let closed = tokio::time::timeout(Duration::from_secs(15), closed)
        .await
        .unwrap();
    eprintln!(
        "closed={} elapsed_ms={}",
        closed.len(),
        start.elapsed().as_millis()
    );
    assert_eq!(closed.len(), 1);
    assert_eq!(closed[0], 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn overlapping_workspaces() {
    tokio::time::timeout(Duration::from_secs(30), exercise(24, 4, 3, 2))
        .await
        .unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "5000 subscribers across 24 overlapping teams and 2016 app IDs"]
async fn many_apps_and_people() {
    tokio::time::timeout(Duration::from_secs(600), exercise(5000, 24, 28, 3))
        .await
        .unwrap();
}

async fn exercise(people: usize, teams: usize, apps: usize, rounds: usize) {
    let w = perf_bench::world(people, 2).await;
    let owner = w.users[0].clone();
    let spaces = w
        .store
        .write(move |tx| {
            let mut ids = Vec::new();
            for team in 0..=teams {
                let ws = orgs::create_workspace(tx, &owner, "acme", &format!("Team {team}"), None)?;
                ids.push(ws.id);
            }
            for i in 1..people {
                for team in [i % teams, (i + 1) % teams, teams] {
                    tx.set_scope_member(
                        MemberScope::Workspace,
                        &ids[team],
                        &format!("u{i}"),
                        "member",
                    )?;
                }
            }
            Ok(ids)
        })
        .await
        .unwrap();

    let open = |i: usize, cursor| {
        crate::events::stream(
            w.store.clone(),
            w.users[i].clone(),
            "o".into(),
            w.tokens[i].clone(),
            cursor,
        )
    };
    let mut feeds = Vec::new();
    for i in 0..people {
        let mut feed = open(i, None).await.boxed();
        assert!(feed
            .next()
            .await
            .unwrap()
            .unwrap()
            .starts_with(b"event: ready"));
        feeds.push(Some(feed));
    }
    for round in 0..rounds {
        let start = Instant::now();
        let cursor = w.store.events().head("o");
        for slot in feeds.iter_mut().skip(round).step_by(10) {
            *slot = None;
        }
        let count = teams * apps;
        let mut expected = Vec::new();
        // All apps use the same room and item names. A final shared edit fences the private edits.
        for index in 0..=count {
            let team = index / apps;
            let writer = if team == teams { 0 } else { team + teams };
            let user = w.users[writer].clone();
            let app = match round * count + index {
                _ if index == count => "dev.mini.teamboard".to_owned(),
                0 => "dev.mini.notes".to_owned(),
                1 => "dev.mini.canvas".to_owned(),
                k => format!("dev.mini.fixture{k}"),
            };
            let room = collab::RoomPath {
                org: "o".into(),
                scope_kind: "workspace".into(),
                scope_id: spaces[team].clone(),
                app_id: app.clone(),
                room: "shared".into(),
            };
            let input = collab::OpsIn {
                session: Some(format!("writer{writer}")),
                ops: vec![json!({"op":"set","id":"card","value":{"index":index,"round":round}})],
            };
            let generation = w
                .store
                .write_after_commit(
                    move |tx| collab::send(tx, &user, &room, input),
                    |hub, (answer, draft)| {
                        hub.publish_collab_ops(draft.unwrap());
                        answer["roomGeneration"].as_str().unwrap().to_owned()
                    },
                )
                .await
                .unwrap();
            expected.push((
                team,
                format!("{app}/shared"),
                format!("u{writer}"),
                generation,
            ));
        }
        let spaces = &spaces;
        let expected = &expected;
        stream::iter(feeds.iter_mut().enumerate())
            .for_each_concurrent(128, |(i, slot)| async move {
                if slot.is_none() {
                    let mut feed = open(i, Some(cursor)).await.boxed();
                    assert!(feed
                        .next()
                        .await
                        .unwrap()
                        .unwrap()
                        .starts_with(b"event: ready"));
                    *slot = Some(feed);
                }
                let feed = slot.as_mut().unwrap();
                for (idx, (team, target, actor, generation)) in expected.iter().enumerate() {
                    if i != 0 && *team != teams && *team != i % teams && *team != (i + 1) % teams {
                        continue;
                    }
                    let bytes = loop {
                        let frame = feed.next().await.unwrap().unwrap();
                        if !frame.starts_with(b":") {
                            break frame;
                        }
                    };
                    let data = std::str::from_utf8(&bytes)
                        .unwrap()
                        .lines()
                        .find_map(|l| l.strip_prefix("data: "))
                        .unwrap();
                    let e: serde_json::Value = serde_json::from_str(data).unwrap();
                    assert_eq!(e["type"], "collab.ops", "reader {i}: {e}");
                    assert_eq!(e["seq"], cursor + idx as u64 + 1, "reader {i}");
                    assert_eq!(e["scope"]["workspaceId"], spaces[*team]);
                    assert_eq!(e["target"]["id"], target.as_str());
                    assert_eq!(e["actorId"], actor.as_str());
                    assert_eq!(e["data"]["roomGeneration"], generation.as_str());
                    let op = &e["data"]["ops"][0];
                    assert_eq!(op["id"], "card");
                    assert_eq!(op["value"]["index"], idx);
                    assert_eq!(op["value"]["round"], round);
                }
            })
            .await;
        eprintln!(
            "teams={teams} people={people} apps={count} round={round} elapsed_ms={}",
            start.elapsed().as_millis()
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn room_generation_smoke() {
    generation_race(3).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "5000 writers across 1000 overlapping workspaces and app IDs"]
async fn room_generation_load() {
    tokio::time::timeout(Duration::from_secs(600), generation_race(1000))
        .await
        .unwrap();
}

async fn generation_race(apps: usize) {
    // Six writers per workspace. The last also belongs to the next workspace.
    let people = apps * 5;
    let world = perf_bench::world(people, 2).await;
    let w = &world;
    let start = Instant::now();
    stream::iter(0..apps)
        .for_each_concurrent(2, |app| async move {
            let writers = (0..6).map(|i| (5 * app + i) % people).collect::<Vec<_>>();
            let owner = w.users[0].clone();
            let members = writers.clone();
            let scope_id = w.store.write(move |tx| {
                let ws = orgs::create_workspace(tx, &owner, "acme", &format!("Group {app}"), None)?;
                for i in members.into_iter().filter(|&i| i != 0) {
                    tx.set_scope_member(MemberScope::Workspace, &ws.id, &format!("u{i}"), "member")?;
                }
                Ok(ws.id)
            }).await.unwrap();
            let room = collab::RoomPath {
                org: "o".into(),
                scope_kind: "workspace".into(),
                scope_id,
                app_id: format!("dev.mini.fixture{app}"),
                room: "shared".into(),
            };
            let seed = || {
                let room = room.clone();
                let owner = w.users[0].clone();
                let ops = (0..6).map(|slot| json!({"op":"set","id":format!("drop{slot}"),"value":app})).collect();
                w.store.write(move |tx| {
                    let (reply, _) = collab::send(tx, &owner, &room, collab::OpsIn { session: None, ops })?;
                    assert_eq!(reply["head"], 6);
                    Ok(reply["roomGeneration"].as_str().unwrap().to_owned())
                })
            };
            let old = seed().await.unwrap();
            let owner = w.users[0].clone();
            let target = room.clone();
            w.store.write(move |tx| collab::delete(tx, &owner, &target)).await.unwrap();
            let fresh = seed().await.unwrap();
            assert_ne!(old, fresh);
            let load = |i: usize, since| {
                let user = w.users[i].clone();
                let room = room.clone();
                w.store.read(move |tx| collab::load(tx, &user, &room, since))
            };
            let delta = load(writers[0], Some(6)).await.unwrap();
            assert_eq!(delta["roomGeneration"], fresh);
            assert_eq!(delta["ops"], json!([]));

            // Pair every offline batch with a live one, including the same entry and arrangement keys.
            stream::iter(0..12).for_each_concurrent(12, |n| {
                let slot = n / 2;
                let stale = n % 2 == 0;
                let generation = if stale { &old } else { &fresh };
                let user = w.users[writers[slot]].clone();
                let room = room.clone();
                let ops = vec![
                    json!({"op":"set","id":format!("card{slot}"),"value":[app,stale],"roomGeneration":generation}),
                    json!({"op":"del","id":format!("drop{slot}"),"roomGeneration":generation}),
                    json!({"op":"arr","key":format!("order{slot}"),"value":[app,stale],"roomGeneration":generation}),
                ];
                let current = &fresh;
                async move {
                    let (reply, event) = w.store.write(move |tx| collab::send(tx, &user, &room, collab::OpsIn { session: None, ops })).await.unwrap();
                    assert_eq!(reply["roomGeneration"], *current);
                    assert_eq!(event.is_some(), !stale);
                    if stale {
                        assert_eq!(reply["applied"], json!([]));
                        assert_eq!(reply["rejected"], json!([
                            {"i":0,"code":"room_replaced"},
                            {"i":1,"code":"room_replaced"},
                            {"i":2,"code":"room_replaced"}
                        ]));
                    } else {
                        assert_eq!(reply["rejected"], json!([]));
                        assert_eq!(reply["applied"].as_array().unwrap().len(), 3);
                    }
                }
            }).await;
            for i in writers {
                let doc = load(i, None).await.unwrap();
                assert_eq!(doc["roomGeneration"], fresh);
                assert_eq!(doc["head"], 24);
                for slot in 0..6 {
                    assert_eq!(doc["entries"][format!("card{slot}")]["value"], json!([app,false]));
                    assert_eq!(doc["entries"][format!("drop{slot}")]["tomb"], true);
                    assert_eq!(doc["arrangement"][format!("order{slot}")]["value"], json!([app,false]));
                }
            }
        })
        .await;
    eprintln!(
        "people={people} apps={apps} stale_ops={} fresh_ops={} elapsed_ms={}",
        apps * 18,
        apps * 18,
        start.elapsed().as_millis()
    );
}
