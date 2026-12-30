use super::*;

fn state() -> State {
    State {
        view: TunnelSnapshot {
            phase: TunnelPhase::Starting,
            public_url: None,
            pid: Some(42),
            logs: vec![],
            error: None,
            supports_sse: false,
        },
        connected: HashSet::new(),
        logs: VecDeque::new(),
        secret: Zeroizing::new("secret-value".into()),
        origin: "http://127.0.0.1:17411".into(),
        wake: Arc::default(),
    }
}

#[test]
fn url_is_not_connectivity_and_connections_are_counted() {
    let mut state = state();
    observe_line(&mut state, "| https://some-name.trycloudflare.com |");
    assert_eq!(
        state.view.public_url.as_deref(),
        Some("https://some-name.trycloudflare.com")
    );
    assert_eq!(state.view.phase, TunnelPhase::Starting);
    for index in [0, 1] {
        observe_line(
            &mut state,
            &format!(r#"{{"connIndex":{index},"message":"Registered tunnel connection"}}"#),
        );
    }
    assert_eq!(state.view.phase, TunnelPhase::Running);
    observe_line(
        &mut state,
        r#"{"connIndex":0,"message":"Connection terminated"}"#,
    );
    assert_eq!(state.view.phase, TunnelPhase::Running);
    observe_line(
        &mut state,
        r#"{"connIndex":1,"message":"Retrying connection in up to 1s"}"#,
    );
    assert_eq!(state.view.phase, TunnelPhase::Reconnecting);
    state.view.phase = TunnelPhase::Stopped;
    observe_line(
        &mut state,
        r#"{"connIndex":0,"message":"Registered tunnel connection"}"#,
    );
    assert_eq!(state.view.phase, TunnelPhase::Stopped);
}

#[test]
fn urls_must_be_exact_https_origins() {
    for url in [
        "https://evil.test/a.trycloudflare.com",
        "https://x.trycloudflare.com.evil.test",
        "http://x.trycloudflare.com",
        "https://nested.x.trycloudflare.com",
        "https://x.trycloudflare.com@evil.test",
        "https://x.trycloudflare.com?token=secret",
    ] {
        assert!(parse_quick_url(url).is_none(), "{url}");
    }
    for url in [
        "https://user:pass@example.com",
        "https://example.com?token=x",
        "https://example.com/path",
        "https://127.0.0.1",
        "https://example.com:8443",
    ] {
        assert!(validate_public_url(url).is_err(), "{url}");
    }
}

#[test]
fn logs_scrub_and_bound_even_without_newline() {
    let mut state = state();
    observe_line(&mut state, "failure secret-value");
    observe_line(&mut state, "Authorization: Bearer unrelated-credential");
    assert!(!format!("{:?}", state.logs).contains("secret-value"));
    assert!(!format!("{:?}", state.logs).contains("unrelated-credential"));
    for _ in 0..100 {
        observe_line(&mut state, &"a".repeat(2048));
    }
    assert_eq!(state.logs.len(), LOG_LINES);
    assert!(state.logs.iter().all(|line| line.len() <= 1024));
    let state = Arc::new(Mutex::new(state));
    read_logs(
        std::io::Cursor::new(vec![b'a'; MAX_LINE * 20]),
        state.clone(),
    );
    assert_eq!(state.lock().unwrap().logs.len(), LOG_LINES);
}

#[test]
fn remote_configuration_cannot_silently_change_local_origin() {
    let mut state = state();
    let line = serde_json::json!({"message":"Updated to new configuration", "config":serde_json::json!({"ingress":[{"service":"http://127.0.0.1:9999"}]}).to_string()});
    observe_line(&mut state, &line.to_string());
    assert_eq!(state.view.phase, TunnelPhase::Failed);
    assert!(state.view.error.unwrap().contains("17411"));
}

fn config(dir: &Path, binary: PathBuf) -> TunnelConfig {
    TunnelConfig {
        binary,
        profile_dir: dir.to_path_buf(),
        origin_port: 17411,
        protocol: TunnelProtocol::Http2,
        mode: TunnelMode::Quick,
        edge_addrs: vec!["198.41.192.167:7844".parse().unwrap()],
        quick_service: Some("127.0.0.1:18444".parse().unwrap()),
    }
}

#[test]
#[cfg(target_os = "macos")]
fn tokens_use_only_environment_and_protocol_is_explicit() {
    let mut config = config(Path::new("/profile"), "cloudflared".into());
    config.mode = TunnelMode::Named {
        token: "credential-secret".into(),
        public_url: "https://relay.example.com".into(),
    };
    let command = command_for(
        &config,
        Path::new("/profile/relay/config.yml"),
        "http://127.0.0.1:17411",
    )
    .unwrap();
    let args: Vec<_> = command
        .get_args()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    assert!(!args
        .iter()
        .any(|arg| arg.contains("credential-secret") || arg == "--token"));
    assert!(args.windows(2).any(|args| args == ["--protocol", "http2"]));
    assert!(args
        .windows(2)
        .any(|args| args == ["--max-edge-addr-retries", "1"]));
    assert!(command
        .get_envs()
        .any(|(key, value)| key == "TUNNEL_NO_PRECHECKS"
            && value == Some(std::ffi::OsStr::new("true"))));
    assert!(args
        .windows(2)
        .any(|args| args == ["--edge", "198.41.192.167:7844"]));
    assert!(command.get_envs().any(|(key, value)| key == "TUNNEL_TOKEN"
        && value == Some(std::ffi::OsStr::new("credential-secret"))));
}

#[cfg(unix)]
fn mock(dir: &Path, connected: bool) -> PathBuf {
    let file = dir.join("mock-cloudflared");
    let output = if connected {
        "printf '%s\\n' '{\"connIndex\":0,\"message\":\"Registered tunnel connection\"}'\n"
    } else {
        ""
    };
    // exec replaces the shell, so the test has exactly one owned child to reap.
    crate::test_exec::write_executable(&file, &format!("#!/bin/sh\n{output}exec /bin/sleep 120\n"));
    file
}

#[cfg(unix)]
#[tokio::test]
async fn stop_and_drop_reap_only_the_owned_child() {
    let temp = tempfile::tempdir().unwrap();
    let executable = mock(temp.path(), true);
    let mut manager = TunnelManager::start(config(temp.path(), executable.clone()))
        .await
        .unwrap();
    let pid = manager.snapshot().pid.unwrap();
    tokio::time::timeout(Duration::from_secs(3), async {
        while manager.snapshot().phase != TunnelPhase::Running {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    manager.stop().await.unwrap();
    manager.stop().await.unwrap();
    assert_eq!(manager.snapshot().phase, TunnelPhase::Stopped);
    assert_eq!(unsafe { libc::kill(pid as i32, 0) }, -1);
    drop(manager);
    let manager = TunnelManager::start(config(temp.path(), executable))
        .await
        .unwrap();
    let pid = manager.snapshot().pid.unwrap();
    let run_dir = manager.run_dir.clone();
    drop(manager);
    assert_eq!(unsafe { libc::kill(pid as i32, 0) }, -1);
    assert!(!run_dir.exists());
}

#[cfg(unix)]
#[tokio::test]
async fn unexpected_exit_retries_then_reports_failed() {
    let temp = tempfile::tempdir().unwrap();
    let manager = TunnelManager::start(config(temp.path(), PathBuf::from("/usr/bin/true")))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(12), async {
        while manager.snapshot().phase != TunnelPhase::Failed {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let view = manager.snapshot();
    assert!(view.pid.is_none());
    assert!(
        view.error
            .as_deref()
            .is_some_and(|e| e.ends_with("restart limit reached. Start Relay again.")),
        "{:?}",
        view.error
    );
}

/// Before: three exits over the tunnel's whole life used up the budget, however long each run had been connected.
#[cfg(unix)]
#[tokio::test]
async fn a_connector_that_stays_connected_earns_its_restarts_back() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("mock-cloudflared");
    // Connected for well past STABLE_AFTER, then exits cleanly, every time.
    crate::test_exec::write_executable(
        &file,
        "#!/bin/sh\nprintf '%s\\n' '{\"connIndex\":0,\"message\":\"Registered tunnel connection\"}'\nexec /bin/sleep 0.8\n",
    );
    let manager = TunnelManager::start(config(temp.path(), file))
        .await
        .unwrap();
    let mut pids = std::collections::HashSet::new();
    until(
        "five connector runs (four restarts in a row)",
        Duration::from_secs(20),
        || {
            let view = manager.snapshot();
            assert_ne!(view.phase, TunnelPhase::Failed, "{:?}", view.error);
            pids.extend(view.pid);
            pids.len() >= 5
        },
    )
    .await;
}

/// A quick tunnel gets a new address with every run, and an outage lasts longer than three quick tries.
#[cfg(unix)]
#[tokio::test]
async fn a_link_that_worked_comes_back_after_an_outage_at_its_new_address() {
    let temp = tempfile::tempdir().unwrap();
    let (file, down) = (temp.path().join("mock-cloudflared"), temp.path().join("down"));
    crate::test_exec::write_executable(
        &file,
        &format!(
            "#!/bin/sh\n[ -e '{down}' ] && exit 1\necho \"| https://a-$$.trycloudflare.com |\"\nprintf '%s\\n' '{{\"connIndex\":0,\"message\":\"Registered tunnel connection\"}}'\nwhile [ ! -e '{down}' ]; do /bin/sleep 0.05; done\nexit 1\n",
            down = down.display()
        ),
    );
    let manager = TunnelManager::start(config(temp.path(), file)).await.unwrap();
    let up = |manager: &TunnelManager| {
        let view = manager.snapshot();
        view.phase == TunnelPhase::Running && view.public_url == view.pid.map(|pid| format!("https://a-{pid}.trycloudflare.com"))
    };
    until("the first run", Duration::from_secs(5), || up(&manager)).await;
    let first = manager.snapshot().public_url;
    std::fs::write(&down, "").unwrap();
    until("the quick tries are used up", Duration::from_secs(20), || {
        let view = manager.snapshot();
        assert_ne!(view.phase, TunnelPhase::Failed, "{:?}", view.error);
        view.error.is_some_and(|e| e.contains("every minute"))
    })
    .await;
    std::fs::remove_file(&down).unwrap();
    until("the link is back", Duration::from_secs(5), || up(&manager)).await;
    let view = manager.snapshot();
    assert_ne!(view.public_url, first);
    assert_eq!(view.error, None, "nothing is wrong any more");
}

fn supervisor_wakes(manager: &TunnelManager) -> u64 {
    manager
        .state
        .lock()
        .unwrap()
        .wake
        .wakes
        .load(std::sync::atomic::Ordering::Relaxed)
}

async fn until(what: &str, deadline: Duration, mut done: impl FnMut() -> bool) {
    tokio::time::timeout(deadline, async {
        while !done() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("{what} within {deadline:?}"));
}

/// Before: the supervisor woke every 50 ms (17.6/s measured) holding both locks, and spawned under them.
#[cfg(unix)]
#[tokio::test]
async fn a_running_supervisor_sleeps_until_the_connector_exits_then_wakes_at_once() {
    let temp = tempfile::tempdir().unwrap();
    let manager = TunnelManager::start(config(temp.path(), mock(temp.path(), true)))
        .await
        .unwrap();
    let status = Arc::new(tokio::sync::Notify::new());
    manager.notify_status(status.clone());
    let pid = manager.state.lock().unwrap().view.pid.unwrap();
    until("running", Duration::from_secs(3), || {
        manager.state.lock().unwrap().view.phase == TunnelPhase::Running
    })
    .await;
    let before = supervisor_wakes(&manager);
    tokio::time::sleep(Duration::from_secs(2)).await;
    let idle = supervisor_wakes(&manager) - before;
    println!("running supervisor: {idle} wakeups in 2 s (was ~35)");
    assert!(
        idle <= 1,
        "an idle supervisor sleeps: {idle} wakeups in 2 s"
    );
    // Read the phase without `observed()`, which would notice the exit itself: only the supervisor may react here.
    let _ = tokio::time::timeout(Duration::from_millis(10), status.notified()).await;
    let killed = std::time::Instant::now();
    unsafe { libc::kill(pid as i32, libc::SIGKILL) };
    until("the exit is seen", Duration::from_millis(500), || {
        manager.state.lock().unwrap().view.phase == TunnelPhase::Reconnecting
    })
    .await;
    println!("exit noticed after {:?}", killed.elapsed());
    tokio::time::timeout(Duration::from_millis(100), status.notified())
        .await
        .expect("the relay hears the phase change");
    until("restarted", Duration::from_secs(3), || {
        manager
            .state
            .lock()
            .unwrap()
            .view
            .pid
            .is_some_and(|p| p != pid)
    })
    .await;
}

/// A remote configuration routing elsewhere fails the tunnel; the supervisor must kill the connector at once.
#[cfg(unix)]
#[tokio::test]
async fn a_refused_remote_configuration_kills_the_connector_promptly() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("mock-cloudflared");
    let line = r#"{"message":"Updated to new configuration","config":"{\"ingress\":[{\"service\":\"http://127.0.0.1:1\"}]}"}"#;
    crate::test_exec::write_executable(
        &file,
        &format!("#!/bin/sh\nsleep 0.3\nprintf '%s\\n' '{line}'\nexec /bin/sleep 120\n"),
    );
    let manager = TunnelManager::start(config(temp.path(), file))
        .await
        .unwrap();
    let pid = manager.state.lock().unwrap().view.pid.unwrap();
    until("failed", Duration::from_secs(3), || {
        manager.state.lock().unwrap().view.phase == TunnelPhase::Failed
    })
    .await;
    let failed = std::time::Instant::now();
    until(
        "the connector is killed and reaped",
        Duration::from_millis(500),
        || unsafe { libc::kill(pid as i32, 0) } == -1,
    )
    .await;
    println!(
        "refused connector gone {:?} after failing",
        failed.elapsed()
    );
}
