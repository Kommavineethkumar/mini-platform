//! Loopback-only, fixed-destination Quick Tunnel provisioning. The supplied
//! addresses come from Mini's scoped DNS engine; TLS still verifies the official
//! hostname. No incoming headers, redirects or proxy environment are forwarded.

use anyhow::{bail, Result};
use axum::body::{to_bytes, Body};
use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::Router;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{watch, Semaphore};

const HOST: &str = "api.trycloudflare.com";
const LIMIT: usize = 1024 * 1024;

pub struct ProvisioningProxy {
    addr: SocketAddr,
    task: tokio::task::JoinHandle<()>,
    shutdown: watch::Sender<bool>,
}

#[derive(Clone)]
struct ProxyState {
    client: reqwest::Client,
    authority: String,
    permits: Arc<Semaphore>,
    shutdown: watch::Receiver<bool>,
}

impl ProvisioningProxy {
    pub async fn start(addresses: Vec<IpAddr>) -> Result<Self> {
        if addresses.is_empty()
            || addresses.len() > 32
            || addresses
                .iter()
                .any(|ip| ip.is_loopback() || ip.is_unspecified() || ip.is_multicast())
        {
            bail!("provisioning requires resolved public API addresses");
        }
        let addresses: Vec<_> = addresses
            .into_iter()
            .map(|ip| SocketAddr::new(ip, 443))
            .collect();
        let client = reqwest::Client::builder()
            .no_proxy()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(HOST, &addresses)
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(12))
            .build()?;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let (shutdown, mut stopped) = watch::channel(false);
        let router = Router::new()
            .route("/tunnel", post(provision))
            .with_state(ProxyState {
                client,
                authority: addr.to_string(),
                permits: Arc::new(Semaphore::new(2)),
                shutdown: stopped.clone(),
            });
        let task = tokio::spawn(async move {
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(async move {
                    let _ = stopped.changed().await;
                })
                .await;
        });
        Ok(Self {
            addr,
            task,
            shutdown,
        })
    }

    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub async fn stop(mut self) {
        let _ = self.shutdown.send(true);
        let _ = (&mut self.task).await;
    }
}

impl Drop for ProvisioningProxy {
    fn drop(&mut self) {
        // Axum owns connection tasks: signal graceful shutdown rather than merely
        // aborting its accept loop, which would leave those connections detached.
        let _ = self.shutdown.send(true);
    }
}

async fn provision(State(mut state): State<ProxyState>, request: Request) -> Response {
    // Reject browser-originated provisioning and query/path destination tricks.
    if request.uri().query().is_some()
        || request.headers().contains_key(header::ORIGIN)
        || request
            .headers()
            .get(header::HOST)
            .and_then(|h| h.to_str().ok())
            != Some(state.authority.as_str())
    {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let Ok(_permit) = state.permits.try_acquire() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    if *state.shutdown.borrow() {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    tokio::select! {
        _ = state.shutdown.changed() => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        result = tokio::time::timeout(Duration::from_secs(15), forward(&state.client, request)) => match result {
            Ok(response) => response,
            Err(_) => StatusCode::GATEWAY_TIMEOUT.into_response(),
        }
    }
}

async fn forward(client: &reqwest::Client, request: Request) -> Response {
    let Ok(body) = to_bytes(request.into_body(), 4096).await else {
        return StatusCode::PAYLOAD_TOO_LARGE.into_response();
    };
    // Public Quick Tunnel provisioning uses an empty body. Do not expose a general
    // API transport or allow local callers to configure unrelated account state.
    if !body.is_empty() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let Ok(mut upstream) = client
        .post(format!("https://{HOST}/tunnel"))
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::USER_AGENT, "mini-relay")
        .body(body)
        .send()
        .await
    else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    if upstream.status().is_redirection()
        || upstream.content_length().is_some_and(|n| n > LIMIT as u64)
    {
        return StatusCode::BAD_GATEWAY.into_response();
    }
    let status = upstream.status();
    let mut bytes = Vec::new();
    loop {
        match upstream.chunk().await {
            Ok(Some(chunk)) if bytes.len() + chunk.len() <= LIMIT => {
                bytes.extend_from_slice(&chunk)
            }
            Ok(None) => break,
            _ => return StatusCode::BAD_GATEWAY.into_response(),
        }
    }
    (
        status,
        [
            (header::CONTENT_TYPE, "application/json"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        Body::from(bytes),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn only_empty_post_to_fixed_route_and_drop_closes_listener() {
        let proxy = ProvisioningProxy::start(vec!["192.0.2.1".parse().unwrap()])
            .await
            .unwrap();
        let addr = proxy.addr();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let base = format!("http://{addr}");
        assert_eq!(
            client
                .get(format!("{base}/tunnel"))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::METHOD_NOT_ALLOWED
        );
        assert_eq!(
            client
                .post(format!("{base}/other"))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            client
                .post(format!("{base}/tunnel?url=https://evil.test"))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            client
                .post(format!("{base}/tunnel"))
                .header(header::HOST, "hostile.example")
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            client
                .post(format!("{base}/tunnel"))
                .body("{}")
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            client
                .post(format!("{base}/tunnel"))
                .body(vec![0; 5000])
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::PAYLOAD_TOO_LARGE
        );
        proxy.stop().await;
        // A program that another test starts holds a copy of every open listener until it is loaded.
        let closed = async { while tokio::net::TcpStream::connect(addr).await.is_ok() { tokio::time::sleep(Duration::from_millis(20)).await } };
        assert!(tokio::time::timeout(Duration::from_secs(2), closed).await.is_ok(), "the listener stayed open");
        assert!(ProvisioningProxy::start(vec![]).await.is_err());
    }

    #[tokio::test]
    async fn shutdown_cancels_partial_request_and_idle_connection() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let proxy = ProvisioningProxy::start(vec!["192.0.2.1".parse().unwrap()])
            .await
            .unwrap();
        let mut partial = tokio::net::TcpStream::connect(proxy.addr()).await.unwrap();
        let mut idle = tokio::net::TcpStream::connect(proxy.addr()).await.unwrap();
        partial
            .write_all(
                format!(
                    "POST /tunnel HTTP/1.1\r\nHost: {}\r\nContent-Length: 1000\r\n\r\n",
                    proxy.addr()
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(20)).await;
        tokio::time::timeout(Duration::from_secs(2), proxy.stop())
            .await
            .unwrap();
        let mut response = Vec::new();
        tokio::time::timeout(Duration::from_secs(2), partial.read_to_end(&mut response))
            .await
            .unwrap()
            .unwrap();
        assert!(String::from_utf8_lossy(&response).contains("503"));
        let mut byte = [0];
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(2), idle.read(&mut byte))
                .await
                .unwrap()
                .unwrap(),
            0
        );
    }
}
