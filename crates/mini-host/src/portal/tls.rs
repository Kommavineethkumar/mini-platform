//! ureq's RootCerts::Specific replaces WebPki and accepts full certificates only.
//! Extend the same rustls anchors directly to retain their Mozilla name constraints.
use mini_contract::{ErrorCode, MiniError, MiniResult};
use rustls::{ClientConfig, ClientConnection, RootCertStore, StreamOwned};
use std::io::{Read, Write};
use std::sync::Arc;
use ureq::unversioned::resolver::DefaultResolver;
use ureq::unversioned::transport::{
    Buffers, ConnectProxyConnector, ConnectionDetails, Connector, LazyBuffers, NextTimeout,
    TcpConnector, Transport, TransportAdapter,
};

/// The rustls configuration for `MINI_PORTAL_CA_FILE`: the webpki roots plus each certificate in the file. `None` when the
/// variable is unset (the transports keep their own defaults). Read once per pool, so both pools see the same environment.
pub(super) fn private_ca_config() -> MiniResult<Option<Arc<ClientConfig>>> {
    let Some(path) = std::env::var_os("MINI_PORTAL_CA_FILE") else {
        return Ok(None);
    };
    let path = std::path::Path::new(&path);
    let invalid = |reason: String| MiniError::new(ErrorCode::UpstreamError,
        format!("MINI_PORTAL_CA_FILE ({}): {reason}", path.display()));
    let pem = std::fs::read_to_string(path).map_err(|e| invalid(e.to_string()))?;
    let mut roots = RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
    let mut remaining = pem.trim();
    if remaining.is_empty() {
        return Err(invalid("expected at least one PEM certificate".into()));
    }
    while !remaining.is_empty() {
        const END: &str = "-----END CERTIFICATE-----";
        let end = remaining.find(END).filter(|_| remaining.starts_with("-----BEGIN CERTIFICATE-----"))
            .ok_or_else(|| invalid("expected a PEM certificate".into()))? + END.len();
        let cert = ureq::tls::Certificate::from_pem(&remaining.as_bytes()[..end])
            .map_err(|e| invalid(e.to_string()))?;
        roots.add(cert.der().into()).map_err(|e| invalid(e.to_string()))?;
        remaining = remaining[end..].trim_start();
    }
    let tls = ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions().map_err(|e| invalid(e.to_string()))?
        .with_root_certificates(roots).with_no_client_auth();
    Ok(Some(Arc::new(tls)))
}

pub(super) fn build_agent(config: ureq::config::Config) -> MiniResult<ureq::Agent> {
    let Some(tls) = private_ca_config()? else {
        return Ok(config.into());
    };
    let connector = ().chain(ConnectProxyConnector::default()).chain(TcpConnector::default())
        .chain(PortalTls(tls));
    Ok(ureq::Agent::with_parts(config, connector, DefaultResolver::default()))
}

/// The async client for the Portal event stream, trusting the same roots as [`build_agent`]. It keeps no connections: over
/// HTTP/2 a stream that is opened again would share the connection of the one before, which is the dead one it is replacing.
pub(super) fn build_sse_client() -> MiniResult<reqwest::Client> {
    sse_client_from(reqwest::Client::builder())
}

pub(super) fn sse_client_from(builder: reqwest::ClientBuilder) -> MiniResult<reqwest::Client> {
    let mut builder = builder.connect_timeout(std::time::Duration::from_secs(30)).pool_max_idle_per_host(0);
    if let Some(tls) = private_ca_config()? {
        builder = builder.use_preconfigured_tls((*tls).clone());
    }
    builder.build().map_err(|e| MiniError::internal(format!("Could not initialize Portal event transport: {e}")))
}

#[derive(Debug)]
struct PortalTls(Arc<ClientConfig>);

impl<T: Transport> Connector<T> for PortalTls {
    type Out = Box<dyn Transport>;

    fn connect(&self, details: &ConnectionDetails, transport: Option<T>) -> Result<Option<Self::Out>, ureq::Error> {
        let Some(transport) = transport else { return Ok(None) };
        if !details.needs_tls() || transport.is_tls() {
            return Ok(Some(transport.boxed()));
        }
        let host = details.uri.host().ok_or(ureq::Error::Tls("missing Portal hostname"))?;
        let host = host.strip_prefix('[').and_then(|s| s.strip_suffix(']')).unwrap_or(host);
        let name = host.to_owned().try_into().map_err(|_| ureq::Error::Tls("invalid Portal hostname"))?;
        let mut conn = ClientConnection::new(self.0.clone(), name)?;
        let mut sock = TransportAdapter::new(transport.boxed(), details.current_time.clone());
        sock.set_timeout(details.timeout);
        conn.complete_io(&mut sock)?;
        Ok(Some(Box::new(PortalTransport {
            stream: StreamOwned::new(conn, sock),
            buffers: LazyBuffers::new(details.config.input_buffer_size(), details.config.output_buffer_size()),
        })))
    }
}

struct PortalTransport {
    stream: StreamOwned<ClientConnection, TransportAdapter>,
    buffers: LazyBuffers,
}

impl std::fmt::Debug for PortalTransport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("PortalTransport")
    }
}

impl Transport for PortalTransport {
    fn buffers(&mut self) -> &mut dyn Buffers { &mut self.buffers }

    fn transmit_output(&mut self, amount: usize, timeout: NextTimeout) -> Result<(), ureq::Error> {
        self.stream.sock.set_timeout(timeout);
        self.stream.write_all(&self.buffers.output()[..amount])?;
        Ok(())
    }

    fn await_input(&mut self, timeout: NextTimeout) -> Result<bool, ureq::Error> {
        self.stream.sock.set_timeout(timeout);
        let count = self.stream.read(self.buffers.input_append_buf())?;
        self.buffers.input_appended(count);
        Ok(count > 0)
    }

    fn is_open(&mut self) -> bool { self.stream.sock.get_mut().is_open() }
    fn is_tls(&self) -> bool { true }
}
