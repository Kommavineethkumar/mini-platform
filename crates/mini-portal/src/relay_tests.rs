use super::*;
#[path = "../tests/common/mod.rs"]
mod common;

fn session(scope: AccessScope) -> Arc<RelaySession> {
    owned_session("test", "test", scope)
}
/// A session `id` counted against `owner`, live for a minute.
fn owned_session(id: &str, owner: &str, scope: AccessScope) -> Arc<RelaySession> {
    let now = now_ms();
    let (updates, _) = broadcast::channel(64);
    Arc::new(RelaySession {
        id: id.into(),
        owner: owner.into(),
        made_by: None,
        inner: Mutex::new(SessionInner {
            host_secret_hash: sha256_hex(b"host"),
            pair_code_hash: sha256_hex(b"code"),
            pair_expires_at: now + 60_000,
            failed_pairs: 0,
            expires_at: now + 60_000,
            assets: HashMap::new(),
            cached_index_html: None,
            snapshot: json!({"apps":[{"id":"notes","actions":[{"id":"notes.list"}]}],"sessions":[{"appId":"terminal","preview":"private"}],"requests":[],"shell":{"activeAppId":"terminal","openViews":[],"activities":[],"statusItems":[]}}),
            snapshot_gen: 1,
            cached_full_frame: None,
            devices: vec![DeviceEntry {
                info: PairedDeviceInfo {
                    id: "phone".into(),
                    name: "Phone".into(),
                    paired_at: now,
                    last_seen_at: now,
                    via: "relay".into(),
                },
                token_hash: sha256_hex(b"client"),
                scope,
                selected_apps: vec!["notes".into()],
            }],
            cached_devices: None,
            queued: VecDeque::new(),
            waiters: HashMap::new(),
            closed: false,
            host_seen_at: now,
            snapshot_at: now,
            scope,
            selected_apps: vec!["notes".into()],
            commands: HashMap::new(),
        }),
        host_notify: Notify::new(),
        updates,
    })
}
/// One caller used to be able to take every session slot of the portal; the portal-wide refusal was a 409.
#[test]
fn session_creation_is_capped_per_caller_and_portal_wide_and_expired_sessions_do_not_count() {
    let hub = RelayHub::default();
    let now = now_ms();
    let add = |id: &str, owner: &str, max_total: usize, max_owner: usize| {
        hub.admit(owned_session(id, owner, AccessScope::Full), now, max_total, max_owner)
    };
    let live = || hub.sessions.read().unwrap().len();
    let refusal = |e: ApiError| (e.0.code, e.0.detail.as_ref().and_then(|d| d["retryAfterMs"].as_i64()).unwrap());
    // A caller's own cap: the third is refused, another caller is not.
    assert!(add("a1", "user:a", 10, 2).is_ok());
    assert!(add("a2", "user:a", 10, 2).is_ok());
    let (code, retry) = refusal(add("a3", "user:a", 10, 2).unwrap_err());
    assert_eq!(code, ErrorCode::RateLimited);
    assert!((1_000..=60_000).contains(&retry), "until the caller's first session expires: {retry}");
    assert!(add("b1", "addr:203.0.113.7", 10, 2).is_ok());
    assert_eq!(live(), 3, "a refused session is not kept");
    // The portal's cap, whoever asks.
    let (code, _) = refusal(add("c1", "user:c", 3, 2).unwrap_err());
    assert_eq!(code, ErrorCode::RateLimited);
    assert_eq!(ApiError(MiniError::new(code, "x")).into_response().status(), StatusCode::TOO_MANY_REQUESTS);
    // An expired session and an ended one are swept before the count: both of the caller's slots are free again.
    hub.sessions.read().unwrap()["a1"].inner.lock().unwrap().expires_at = now - 1;
    hub.sessions.read().unwrap()["a2"].inner.lock().unwrap().closed = true;
    assert!(add("a3", "user:a", 3, 2).is_ok());
    assert!(add("a4", "user:a", 3, 2).is_ok());
    assert!(add("a5", "user:a", 10, 2).is_err());
    let mut ids: Vec<String> = hub.sessions.read().unwrap().keys().cloned().collect();
    ids.sort();
    assert_eq!(ids, ["a3", "a4", "b1"]);
}
#[test]
fn scoped_snapshots_hide_unselected_apps_and_host_health_is_independent() {
    let s = session(AccessScope::SelectedApps);
    let mut inner = s.inner.lock().unwrap();
    inner.host_seen_at = now_ms() - 40_000;
    inner.snapshot_at = now_ms() - 80_000;
    let snapshot = device_snapshot(&inner, "phone");
    assert_eq!(snapshot["hostOnline"], false);
    assert!(snapshot["snapshotAgeMs"].as_i64().unwrap() >= 80_000);
    assert_eq!(snapshot["sessions"], json!([]));
    assert!(snapshot["shell"]["activeAppId"].is_null());
    assert_eq!(snapshot["apps"][0]["id"], "notes");
    assert!(!allows(
        AccessScope::SelectedApps,
        &inner.selected_apps,
        &inner.snapshot,
        &json!({"op":"invoke_action","appId":"notes","action":"terminal.exec"})
    ));
}
#[test]
fn host_poll_discards_expired_disconnected_and_cancelled_commands() {
    let p = common::start();
    let state = p.portal.as_ref().unwrap().state().clone();
    let s = session(AccessScope::Full);
    let mut receivers = Vec::new();
    for (id, device, deadline, open) in [
        ("expired", "phone", now_ms() - 1, true),
        ("revoked", "gone", now_ms() + 10_000, true),
        ("cancelled", "phone", now_ms() + 10_000, false),
        ("valid", "phone", now_ms() + 10_000, true),
    ] {
        let (tx, rx) = oneshot::channel();
        if open {
            receivers.push(rx);
        } else {
            drop(rx);
        }
        let mut inner = s.inner.lock().unwrap();
        inner.waiters.insert(id.into(), tx);
        inner.queued.push_back(QueuedCommand {
            command_id: id.into(),
            device_id: device.into(),
            command: json!({"op":"invoke_action","action":"notes.list"}),
            deadline,
        });
    }
    state
        .inner
        .relay
        .sessions
        .write()
        .unwrap()
        .insert("test".into(), s.clone());
    let mut headers = HeaderMap::new();
    headers.insert(HOST_SECRET_HEADER, "host".parse().unwrap());
    let result =
        p.rt.block_on(host_poll(
            State(state),
            Path("test".into()),
            headers,
            Q(HashMap::from([("waitMs".into(), "0".into())])),
        ))
        .unwrap_or_else(|e| panic!("{}", e.0.message))
        .0;
    assert_eq!(result["commands"].as_array().unwrap().len(), 1);
    assert_eq!(result["commands"][0]["commandId"], "valid");
}
#[test]
fn cancellation_is_device_bound_and_prevents_execution() {
    let p = common::start();
    let state = p.portal.as_ref().unwrap().state().clone();
    let s = session(AccessScope::Full);
    let (tx, _rx) = oneshot::channel();
    {
        let mut inner = s.inner.lock().unwrap();
        let command = json!({"op":"invoke_action","action":"notes.list"});
        inner
            .commands
            .insert("phone:id".into(), ("phone".into(), command.clone(), None));
        inner.waiters.insert("phone:id".into(), tx);
        inner.queued.push_back(QueuedCommand {
            command_id: "phone:id".into(),
            device_id: "phone".into(),
            command,
            deadline: now_ms() + 10_000,
        });
    }
    state
        .inner
        .relay
        .sessions
        .write()
        .unwrap()
        .insert("test".into(), s.clone());
    let mut headers = HeaderMap::new();
    headers.insert(header::AUTHORIZATION, "Bearer client".parse().unwrap());
    let result =
        p.rt.block_on(cancel_command(
            State(state),
            Path(("test".into(), "id".into())),
            headers,
        ))
        .unwrap_or_else(|e| panic!("{}", e.0.message))
        .0;
    assert_eq!(result["lifecycle"], "cancelled");
    assert!(s.inner.lock().unwrap().queued.is_empty());
}

#[test]
#[ignore = "Portal relay benchmark: CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test -p mini-portal --release --lib bench_portal_relay_hub -- --ignored --nocapture"]
fn bench_portal_relay_hub() {
    use std::time::Instant;
    let hub = RelayHub::default();
    let now = now_ms();
    for i in 0..256usize {
        let s = owned_session(&format!("rs_{i}"), &format!("user:{}", i / 4), AccessScope::Full);
        if i == 0 {
            let mut inner = s.inner.lock().unwrap();
            inner.assets.insert(
                "index.html".into(),
                hub.intern_asset(
                    "text/html".into(),
                    format!("<!doctype html><html><head><title>Mini Remote</title></head><body>{}</body></html>", "x".repeat(8192)).into_bytes(),
                ),
            );
            for d in 1..20usize {
                inner.devices.push(DeviceEntry {
                    info: PairedDeviceInfo {
                        id: format!("dev_{d}"),
                        name: format!("Phone {d}"),
                        paired_at: now,
                        last_seen_at: now,
                        via: "relay".into(),
                    },
                    token_hash: sha256_hex(format!("tok_{d}").as_bytes()),
                    scope: AccessScope::Full,
                    selected_apps: Vec::new(),
                });
            }
        }
        hub.admit(s, now, 1024, 32).ok().unwrap();
    }

    // R1a: 50,000 session lookups across 256 live sessions
    let t_get = Instant::now();
    for i in 0..50_000usize {
        let s = hub.get_session(&format!("rs_{}", i & 255)).ok().unwrap();
        std::hint::black_box(s);
    }
    let get_el = t_get.elapsed();

    // R1b: 2,000 state broadcasts across 20 paired devices (50% unchanged heartbeats + 50% live diffs)
    let hot = hub.get_session("rs_0").ok().unwrap();
    let snap_a = json!({
        "apps": (0..20).map(|i| json!({"id": format!("app_{i}"), "title": format!("App {i}"), "unread": i, "actions": [{"id": "open"}, {"id": "refresh"}]})).collect::<Vec<_>>(),
        "sessions": (0..10).map(|i| json!({"appId": format!("app_{i}"), "preview": "live collaborative state payload for remote viewport"})).collect::<Vec<_>>(),
        "requests": [],
        "shell": {"activeAppId": "app_0", "openViews": ["main", "inspector"], "activities": [], "statusItems": []}
    });
    let mut snap_b = snap_a.clone();
    snap_b["shell"]["activeAppId"] = json!("app_1");

    let mut lat_ns = Vec::with_capacity(2_000);
    let mut wire_bytes: usize = 0;
    let t_state = Instant::now();
    for i in 0..2_000usize {
        let t0 = Instant::now();
        // Realistic workload: 50% unchanged heartbeats (0,1 -> a,a; 2,3 -> b,b) + 50% live diffs
        let next_snap = if ((i / 2) & 1) == 0 { snap_a.clone() } else { snap_b.clone() };
        let (_devs, emitted) = hot.apply_state_update(next_snap);
        if let Some((full_frame, _gen)) = emitted {
            for _d in 0..20usize {
                let frame = full_frame.clone();
                wire_bytes += frame.len();
                std::hint::black_box(frame);
            }
        }
        lat_ns.push(t0.elapsed().as_nanos());
    }
    let state_el = t_state.elapsed();
    lat_ns.sort_unstable();
    let pct = |v: &[u128], q: f64| v[((v.len() - 1) as f64 * q).round() as usize] as f64 / 1000.0;

    // R1c: 2,000 /remote/{id} HTML bootstrap serves
    let empty_hdrs = HeaderMap::new();
    let t_html = Instant::now();
    for _ in 0..2_000usize {
        let resp = serve_session_asset(&hot, &empty_hdrs, "index.html");
        std::hint::black_box(resp);
    }
    let html_el = t_html.elapsed();

    println!(
        "BENCH R1_portal_relay_hub:\n  \
         R1a get_session (50k): {:.0} ops/s ({:.2}us/op)\n  \
         R1b state_fanout (2k updates x 20 devs): {:.0} upd/s | p50={:.1}us p99={:.1}us | wire={:.2} MiB\n  \
         R1c serve_html (2k): {:.0} req/s ({:.2}us/req)",
        50_000.0 / get_el.as_secs_f64(),
        get_el.as_secs_f64() * 1e6 / 50_000.0,
        2_000.0 / state_el.as_secs_f64(),
        pct(&lat_ns, 0.50),
        pct(&lat_ns, 0.99),
        wire_bytes as f64 / (1024.0 * 1024.0),
        2_000.0 / html_el.as_secs_f64(),
        html_el.as_secs_f64() * 1e6 / 2_000.0,
    );
}

#[test]
fn wave8_relay_assets_pre_gzip_etag_and_immutable_cache() {
    let hub = RelayHub::default();
    let js_body = "export const hello = 'mini-remote-bundle';\n".repeat(400);
    let asset = hub.intern_asset("application/javascript".into(), js_body.as_bytes().to_vec());
    let gz = asset.gz.as_ref().expect("compressible asset should be pre-gzipped once");
    assert!(gz.len() * 10 < asset.bytes.len(), "gzip should cut repetitive JS >90%");
    let s = session(AccessScope::Full);
    s.inner.lock().unwrap().assets.insert("assets/app-abc123.js".into(), asset.clone());

    let mut hdrs = HeaderMap::new();
    hdrs.insert(header::ACCEPT_ENCODING, "gzip, br".parse().unwrap());
    let t0 = std::time::Instant::now();
    for _ in 0..1000 {
        let res = serve_session_asset(&s, &hdrs, "assets/app-abc123.js");
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()[header::CONTENT_ENCODING], "gzip");
        assert_eq!(res.headers()[header::CACHE_CONTROL], "private, max-age=31536000, immutable");
    }
    let avg_us = (t0.elapsed().as_secs_f64() * 1_000_000.0) / 1000.0;
    hdrs.insert(header::IF_NONE_MATCH, asset.etag.as_ref().parse().unwrap());
    let res_304 = serve_session_asset(&s, &hdrs, "assets/app-abc123.js");
    assert_eq!(res_304.status(), StatusCode::NOT_MODIFIED);
    println!("[WAVE8 GUARD portal/RelayAssets 1000x pre-gzipped hit] avg={avg_us:.2}us raw={}B gz={}B 304=ok", asset.bytes.len(), gz.len());
}

#[test]
fn the_page_policy_names_only_a_plain_portal_address() {
    let policy = |host: &str| {
        let mut h = HeaderMap::new();
        h.insert(header::HOST, host.parse().unwrap());
        page_policy(&h)
    };
    assert!(policy("portal.example.com:8443").ends_with("connect-src 'self' http://portal.example.com:8443"));
    for odd in ["a.example; script-src *", "a.example b.example", "[::1]:80", "*"] {
        assert_eq!(policy(odd), page_policy(&HeaderMap::new()), "{odd}");
    }
    assert!(page_policy(&HeaderMap::new()).ends_with("connect-src 'self'"));
}
/// A removed person's desktop went on polling, and the phones paired with it, for up to a day on the session's own secret.
#[test]
fn a_session_ends_with_the_sign_in_that_made_it() {
    let p = common::start();
    let c = common::crew(&p);
    let relay = p.portal.as_ref().unwrap().state().inner.relay.clone();
    let device = json!({"name": "Laptop", "os": "linux", "miniVersion": "1"});
    let on_a_laptop = |email: &str| {
        p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": email, "password": "correct horse", "device": device}))))["token"].as_str().unwrap().to_string()
    };
    let make = |token: Option<&str>| {
        let r = p.call("POST", "/relay/sessions", token, Some(json!({"assets": {"index.html": {"base64": ""}}, "snapshot": {},
            "pairCodeHash": sha256_hex(b"code"), "pairExpiresAt": now_ms() + 60_000})));
        p.ok(r)["sessionId"].as_str().unwrap().to_string()
    };
    let (rahul_laptop, priya_laptop) = (on_a_laptop("rahul@acme.test"), on_a_laptop("priya@acme.test"));
    let removed = [make(Some(&rahul_laptop)), make(Some(&c.rahul))];
    let kept = [make(Some(&priya_laptop)), make(Some(&c.priya)), make(None)];
    let listening = relay.get_session(&removed[0]).unwrap_or_else(|e| panic!("{}", e.0.message)).updates.subscribe();
    let sweep = || p.rt.block_on(relay.end_signed_out(&p.portal.as_ref().unwrap().state().store, now_ms())).unwrap();
    assert_eq!(sweep(), 0, "everybody is still signed in");

    p.ok(p.delete(&format!("/orgs/{}/members/{}", c.w.org, c.rahul_id), &c.w.op));
    assert_eq!(sweep(), 2);
    assert!(removed.iter().all(|id| relay.get_session(id).is_err()));
    assert!(kept.iter().all(|id| relay.get_session(id).is_ok()));
    let mut listening = listening;
    assert!(matches!(listening.try_recv(), Ok(RelayUpdate::Close)), "a phone that is connected is told");

    // Signing out on the laptop and in again there is no removal: its session goes on.
    p.ok(p.post("/auth/logout", &priya_laptop, json!({})));
    assert_eq!(sweep(), 0);
}
