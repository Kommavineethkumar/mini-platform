//! Mini-owned WARP endpoint diagnostics, not a WARP tunnel or cloudflared router.
//!
//! Target documented under "Connectivity checks / Outside tunnel":
//! https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/firewall/

use hickory_net::h3::H3ClientStream;
use serde::{Deserialize, Serialize};
use std::{
    future::Future,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    time::Duration,
};
use tokio::{sync::Semaphore, time::Instant};

pub const SERVER_NAME: &str = "engage.cloudflareclient.com";
pub const ENDPOINT: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(162, 159, 197, 3)), 443);
const URL: &str = "https://engage.cloudflareclient.com/";
// Bound simultaneous management requests without creating an unbounded wait queue.
static PROBES: Semaphore = Semaphore::const_new(4);

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct WarpTestConfig {
    /// Per-transport deadline, including socket and TLS setup; attempts run concurrently.
    pub timeout_ms: u64,
}

impl Default for WarpTestConfig {
    fn default() -> Self {
        Self { timeout_ms: 3_000 }
    }
}

impl WarpTestConfig {
    pub fn validate(&self) -> Result<(), WarpTestError> {
        if !(100..=10_000).contains(&self.timeout_ms) {
            return Err(WarpTestError::InvalidTimeout);
        }
        Ok(())
    }
}

#[derive(Debug, thiserror::Error)]
pub enum WarpTestError {
    #[error("WARP probe timeout must be between 100 and 10000 milliseconds")]
    InvalidTimeout,
    #[error("WARP endpoint probes are busy; try again later")]
    Busy,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum WarpProbeProtocol {
    Https,
    Quic,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WarpAttempt {
    pub protocol: WarpProbeProtocol,
    /// HTTPS: validated TLS plus HTTP response. QUIC: validated TLS and h3 ALPN.
    /// Neither observation establishes WARP authentication or IP forwarding.
    pub transport_reachable: bool,
    pub elapsed_ms: u64,
    pub http_status: Option<u16>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WarpTestResult {
    pub endpoint: SocketAddr,
    pub server_name: &'static str,
    pub scope: &'static str,
    /// Always false: no device registration, credentials, or CONNECT-IP exchange.
    pub authenticated_tunnel: bool,
    /// Always false: stock cloudflared's edge dialer is not intercepted.
    pub cloudflared_routed: bool,
    pub attempts: Vec<WarpAttempt>,
}

/// Probe only the documented WARP connectivity-check endpoint on TCP/UDP 443.
///
/// Uses literal IPs, certificate validation, no environment proxy, no redirects,
/// no registration, no external process, and no changes to the host network.
/// A failed attempt is inconclusive about tunnel availability: this checks an
/// outside-tunnel endpoint, not a registered consumer's assigned tunnel peer.
pub async fn test(config: &WarpTestConfig) -> Result<WarpTestResult, WarpTestError> {
    config.validate()?;
    let _permit = PROBES.try_acquire().map_err(|_| WarpTestError::Busy)?;
    let deadline = Duration::from_millis(config.timeout_ms);
    let (https, quic) = tokio::join!(
        attempt(WarpProbeProtocol::Https, deadline, probe_https(deadline)),
        attempt(WarpProbeProtocol::Quic, deadline, probe_quic()),
    );
    Ok(WarpTestResult {
        endpoint: ENDPOINT,
        server_name: SERVER_NAME,
        scope: "endpointConnectivityOnly",
        authenticated_tunnel: false,
        cloudflared_routed: false,
        attempts: vec![https, quic],
    })
}

async fn probe_https(deadline: Duration) -> Result<Option<u16>, String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .resolve(SERVER_NAME, ENDPOINT)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(deadline)
        .connect_timeout(deadline)
        .pool_max_idle_per_host(0)
        .https_only(true)
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .head(URL)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    // Any HTTP status proves transport reachability, including authorization errors.
    // HEAD avoids downloading a response body; redirects are never followed.
    Ok(Some(response.status().as_u16()))
}

async fn probe_quic() -> Result<Option<u16>, String> {
    // Reuse the existing QUIC/TLS stack solely for its certificate-validated h3
    // connection. No send_message call, DNS payload, or HTTP request is made.
    // There is no CONNECT request, MASQUE authentication, or packet forwarding.
    let stream = H3ClientStream::builder()
        .build(ENDPOINT, SERVER_NAME.into(), "/".into())
        .await
        .map_err(|error| error.to_string())?;
    // Dropping the stream closes its driver's shutdown channel.
    drop(stream);
    Ok(None)
}

async fn attempt(
    protocol: WarpProbeProtocol,
    deadline: Duration,
    probe: impl Future<Output = Result<Option<u16>, String>>,
) -> WarpAttempt {
    let started = Instant::now();
    let result = tokio::time::timeout(deadline, probe)
        .await
        .unwrap_or_else(|_| Err("Endpoint connectivity probe timed out".into()));
    let (transport_reachable, http_status, error) = match result {
        Ok(status) => (true, status, None),
        Err(error) => (false, None, Some(error)),
    };
    WarpAttempt {
        protocol,
        transport_reachable,
        elapsed_ms: started.elapsed().as_millis().min(u64::MAX as u128) as u64,
        http_status,
        error,
    }
}

#[cfg(test)]
#[path = "warp_tests.rs"]
mod tests;
