use super::*;

#[test]
fn validates_deadline_and_rejects_unknown_configuration() {
    assert_eq!(WarpTestConfig::default().timeout_ms, 3_000);
    for timeout_ms in [0, 99, 10_001, u64::MAX] {
        assert!(WarpTestConfig { timeout_ms }.validate().is_err());
    }
    for timeout_ms in [100, 3_000, 10_000] {
        assert!(WarpTestConfig { timeout_ms }.validate().is_ok());
    }
    assert!(serde_json::from_str::<WarpTestConfig>(r#"{"endpoint":"127.0.0.1:80"}"#).is_err());
    assert!(serde_json::from_str::<WarpTestConfig>(r#"{"timeoutMs":-1}"#).is_err());
}

#[tokio::test]
async fn invalid_deadline_is_rejected_before_network_work() {
    assert!(matches!(
        test(&WarpTestConfig { timeout_ms: 0 }).await,
        Err(WarpTestError::InvalidTimeout)
    ));
}

#[tokio::test]
async fn deadline_cancels_and_drops_an_unresponsive_probe() {
    struct OnDrop(std::sync::Arc<std::sync::atomic::AtomicBool>);
    impl Drop for OnDrop {
        fn drop(&mut self) {
            self.0.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    }
    let dropped = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let guard = OnDrop(dropped.clone());
    let result = attempt(
        WarpProbeProtocol::Quic,
        Duration::from_millis(5),
        async move {
            let _guard = guard;
            std::future::pending().await
        },
    )
    .await;
    assert!(!result.transport_reachable);
    assert_eq!(
        result.error.as_deref(),
        Some("Endpoint connectivity probe timed out")
    );
    assert!(dropped.load(std::sync::atomic::Ordering::SeqCst));
}

#[tokio::test]
async fn preserves_failure_and_transport_evidence_without_claiming_a_tunnel() {
    let failure = attempt(WarpProbeProtocol::Quic, Duration::from_secs(1), async {
        Err("invalid peer certificate".into())
    })
    .await;
    assert!(!failure.transport_reachable);
    assert_eq!(failure.error.as_deref(), Some("invalid peer certificate"));
    let forbidden = attempt(WarpProbeProtocol::Https, Duration::from_secs(1), async {
        Ok(Some(403))
    })
    .await;
    assert!(forbidden.transport_reachable);
    assert_eq!(forbidden.http_status, Some(403));
    let result = WarpTestResult {
        endpoint: ENDPOINT,
        server_name: SERVER_NAME,
        scope: "endpointConnectivityOnly",
        authenticated_tunnel: false,
        cloudflared_routed: false,
        attempts: vec![forbidden, failure],
    };
    let value = serde_json::to_value(result).unwrap();
    assert_eq!(value["scope"], "endpointConnectivityOnly");
    assert_eq!(value["authenticatedTunnel"], false);
    assert_eq!(value["cloudflaredRouted"], false);
    assert_eq!(value["attempts"][0]["protocol"], "https");
    assert_eq!(value["attempts"][1]["protocol"], "quic");
}

#[tokio::test]
async fn rejects_excess_concurrency_without_waiting_or_sending() {
    let permits = PROBES.acquire_many(4).await.unwrap();
    assert!(matches!(
        test(&WarpTestConfig::default()).await,
        Err(WarpTestError::Busy)
    ));
    drop(permits);
}

#[tokio::test]
#[ignore = "Explicit public WARP endpoint reachability diagnostic; no tunnel or registration"]
async fn live_warp_endpoint_connectivity() {
    let result = test(&WarpTestConfig::default()).await.unwrap();
    println!("{}", serde_json::to_string_pretty(&result).unwrap());
    assert!(!result.authenticated_tunnel);
    assert!(!result.cloudflared_routed);
    assert_eq!(result.attempts.len(), 2);
    // The network may block either transport. Reachability is diagnostic output,
    // not a condition that offline test suites or restricted networks must pass.
}
