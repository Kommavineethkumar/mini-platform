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
        inner: Mutex::new(SessionInner {
            host_secret_hash: sha256_hex(b"host"),
            pair_code_hash: sha256_hex(b"code"),
            pair_expires_at: now + 60_000,
            failed_pairs: 0,
            expires_at: now + 60_000,
            assets: HashMap::new(),
            snapshot: json!({"apps":[{"id":"notes","actions":[{"id":"notes.list"}]}],"sessions":[{"appId":"terminal","preview":"private"}],"requests":[],"shell":{"activeAppId":"terminal","openViews":[],"activities":[],"statusItems":[]}}),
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
    let live = || hub.sessions.lock().unwrap().len();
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
    hub.sessions.lock().unwrap()["a1"].inner.lock().unwrap().expires_at = now - 1;
    hub.sessions.lock().unwrap()["a2"].inner.lock().unwrap().closed = true;
    assert!(add("a3", "user:a", 3, 2).is_ok());
    assert!(add("a4", "user:a", 3, 2).is_ok());
    assert!(add("a5", "user:a", 10, 2).is_err());
    let mut ids: Vec<String> = hub.sessions.lock().unwrap().keys().cloned().collect();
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
        .lock()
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
        .lock()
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
