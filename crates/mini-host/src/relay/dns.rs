//! App-scoped DNS. No system resolver, routes, proxy environment, or external process is used.
//! Cloudflare wire-format endpoint: https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/

use futures_util::StreamExt;
use hickory_net::{
    h2::HttpsClientStream,
    h3::H3ClientStream,
    proto::{
        op::{DnsRequest, Message, MessageType, OpCode, Query, ResponseCode},
        rr::{Name, RData, Record, RecordType},
    },
    runtime::TokioRuntimeProvider,
    xfer::DnsRequestSender,
};
use serde::{Deserialize, Serialize};
use std::{
    net::{IpAddr, SocketAddr},
    str::FromStr,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpStream, UdpSocket},
    time::timeout,
};

const MAX_PACKET: usize = u16::MAX as usize;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
pub enum DnsProtocol {
    #[default]
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "udp")]
    Udp,
    #[serde(rename = "tcp")]
    Tcp,
    #[serde(rename = "doh", alias = "dohHttp2", alias = "doh_http2")]
    DohHttp2,
    #[serde(rename = "http3", alias = "dohHttp3", alias = "doh_http3")]
    DohHttp3,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct DnsConfig {
    pub protocol: DnsProtocol,
    /// Literal IPs avoid a system-DNS bootstrap. Port applies to UDP/TCP; DoH uses 443.
    pub nameservers: Vec<SocketAddr>,
    /// Deadline per protocol/server attempt, including connection setup and body read.
    pub timeout_ms: u64,
}

impl Default for DnsConfig {
    fn default() -> Self {
        Self {
            protocol: DnsProtocol::Auto,
            nameservers: vec![
                SocketAddr::from(([1, 1, 1, 1], 53)),
                SocketAddr::from(([1, 0, 0, 1], 53)),
            ],
            timeout_ms: 2_000,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsCapability {
    pub protocol: DnsProtocol,
    /// Compiled transport support, not a claim of current network reachability.
    pub available: bool,
    pub encrypted: bool,
    pub detail: String,
}

pub fn capabilities() -> Vec<DnsCapability> {
    [
        (
            DnsProtocol::Auto,
            false,
            "HTTP/3 → HTTP/2 → UDP → TCP; fallback may send plaintext DNS",
        ),
        (
            DnsProtocol::Udp,
            false,
            "Native UDP; truncated answers retry over TCP",
        ),
        (DnsProtocol::Tcp, false, "Native length-prefixed TCP DNS"),
        (
            DnsProtocol::DohHttp2,
            true,
            "Native HTTP/2 with TLS certificate validation; no HTTP/1 fallback",
        ),
        (
            DnsProtocol::DohHttp3,
            true,
            "Native HTTP/3 over QUIC via Hickory/h3/h3-quinn/quinn; no HTTP/2 fallback",
        ),
    ]
    .into_iter()
    .map(|(protocol, encrypted, detail)| DnsCapability {
        protocol,
        available: true,
        encrypted,
        detail: detail.into(),
    })
    .collect()
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsAttempt {
    pub protocol: DnsProtocol,
    pub server: SocketAddr,
    pub elapsed_ms: u64,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, thiserror::Error)]
#[error("{message}")]
#[serde(rename_all = "camelCase")]
pub struct DnsError {
    pub message: String,
    pub attempts: Vec<DnsAttempt>,
}

impl DnsError {
    pub(super) fn new(message: impl ToString) -> Self {
        Self {
            message: message.to_string(),
            attempts: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsSrv {
    pub priority: u16,
    pub weight: u16,
    pub port: u16,
    pub target: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsRecord {
    pub name: String,
    pub record_type: String,
    pub ttl: u32,
    pub data: String,
    pub address: Option<IpAddr>,
    pub srv: Option<DnsSrv>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsResult {
    pub hostname: String,
    pub addresses: Vec<IpAddr>,
    pub records: Vec<DnsRecord>,
    /// Actual transports used by successful queries (A and AAAA can differ).
    pub protocols: Vec<DnsProtocol>,
    pub response_code: u16,
    pub elapsed_ms: u64,
    pub attempts: Vec<DnsAttempt>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsTestResult {
    pub ok: bool,
    pub result: Option<DnsResult>,
    pub error: Option<DnsError>,
    pub capabilities: Vec<DnsCapability>,
}

#[derive(Clone, Debug)]
pub struct DnsEngine {
    config: DnsConfig,
}

impl DnsEngine {
    pub fn new(config: DnsConfig) -> Result<Self, DnsError> {
        if config.nameservers.is_empty() || config.nameservers.len() > 4 {
            return Err(DnsError::new(
                "DNS requires between one and four literal nameserver addresses",
            ));
        }
        if !(1..=10_000).contains(&config.timeout_ms) {
            return Err(DnsError::new("DNS timeout must be between 1 and 10000 ms"));
        }
        if config
            .nameservers
            .iter()
            .any(|s| s.port() == 0 || s.ip().is_unspecified() || s.ip().is_multicast())
        {
            return Err(DnsError::new(
                "DNS nameserver must be a unicast IP with a nonzero port",
            ));
        }
        Ok(Self { config })
    }

    pub fn capabilities(&self) -> Vec<DnsCapability> {
        capabilities()
    }

    /// Raw single-question DNS exchange, preserving all RR types and negative answers.
    /// The original ID is restored after DoH's RFC 8484 zero-ID exchange.
    pub async fn exchange(&self, packet: &[u8]) -> Result<Vec<u8>, DnsError> {
        self.exchange_traced(packet).await.map(|(bytes, _)| bytes)
    }

    pub async fn test(&self, hostname: &str) -> DnsTestResult {
        let (result, error) = match self.resolve(hostname).await {
            Ok(result) => (Some(result), None),
            Err(error) => (None, Some(error)),
        };
        DnsTestResult {
            ok: result.is_some(),
            result,
            error,
            capabilities: capabilities(),
        }
    }

    /// Resolve A and AAAA concurrently. One working family is sufficient; all attempts are reported.
    pub async fn resolve(&self, hostname: &str) -> Result<DnsResult, DnsError> {
        let started = Instant::now();
        let (v4, v6) = tokio::join!(self.query(hostname, "A"), self.query(hostname, "AAAA"));
        let mut result = DnsResult {
            hostname: hostname.into(),
            addresses: Vec::new(),
            records: Vec::new(),
            protocols: Vec::new(),
            response_code: 0,
            elapsed_ms: 0,
            attempts: Vec::new(),
        };
        for family in [v4, v6] {
            match family {
                Ok(answer) => {
                    result.addresses.extend(answer.addresses);
                    result.records.extend(answer.records);
                    for protocol in answer.protocols {
                        if !result.protocols.contains(&protocol) {
                            result.protocols.push(protocol);
                        }
                    }
                    result.attempts.extend(answer.attempts);
                }
                Err(error) => result.attempts.extend(error.attempts),
            }
        }
        result.elapsed_ms = elapsed_ms(started);
        if result.addresses.is_empty() {
            return Err(DnsError {
                message: format!("No A or AAAA addresses found for {hostname}"),
                attempts: result.attempts,
            });
        }
        result.addresses.sort();
        result.addresses.dedup();
        Ok(result)
    }

    /// Query any ordinary record type, including TXT and SRV. NXDOMAIN is a DNS result,
    /// not a transport failure. Absolute names prevent search-domain or hosts-file lookup.
    pub async fn query(&self, hostname: &str, record_type: &str) -> Result<DnsResult, DnsError> {
        let started = Instant::now();
        let hostname_without_dot = hostname.strip_suffix('.').unwrap_or(hostname);
        if hostname.is_empty() || hostname_without_dot.len() > 253 || hostname.trim() != hostname {
            return Err(DnsError::new("Invalid DNS name"));
        }
        let mut name =
            Name::from_str(&format!("{hostname_without_dot}.")).map_err(DnsError::new)?;
        let rr_type =
            RecordType::from_str(&record_type.to_ascii_uppercase()).map_err(DnsError::new)?;
        if matches!(rr_type, RecordType::AXFR | RecordType::IXFR) {
            return Err(DnsError::new("DNS zone transfers are not supported"));
        }
        let mut result = DnsResult {
            hostname: hostname.into(),
            addresses: Vec::new(),
            records: Vec::new(),
            protocols: Vec::new(),
            response_code: 0,
            elapsed_ms: 0,
            attempts: Vec::new(),
        };
        let mut visited = Vec::new();
        for _ in 0..16 {
            if visited.contains(&name) {
                break;
            }
            visited.push(name.clone());
            let mut request = Message::query();
            request.metadata.id = rand::random();
            request.metadata.recursion_desired = true;
            request.add_query(Query::query(name.clone(), rr_type));
            let (packet, attempts) = self
                .exchange_traced(&request.to_vec().map_err(DnsError::new)?)
                .await
                .map_err(|mut error| {
                    error.attempts.splice(0..0, result.attempts.clone());
                    error
                })?;
            let response = Message::from_vec(&packet).map_err(DnsError::new)?;
            let protocol = attempts
                .last()
                .expect("successful exchange has an attempt")
                .protocol;
            if !result.protocols.contains(&protocol) {
                result.protocols.push(protocol);
            }
            result.attempts.extend(attempts);
            result
                .records
                .extend(response.answers.iter().map(record_result));
            result.response_code = response.metadata.response_code.into();
            result.elapsed_ms = elapsed_ms(started);
            if response.metadata.response_code != ResponseCode::NoError {
                return Ok(result);
            }
            // Only accept records belonging to the requested name or its CNAME chain.
            let mut names = vec![name.clone()];
            for _ in 0..16 {
                let next = response
                    .answers
                    .iter()
                    .find_map(|record| match &record.data {
                        RData::CNAME(target)
                            if names.last() == Some(&record.name)
                                && record.dns_class == request.queries[0].query_class()
                                && !names.contains(&target.0) =>
                        {
                            Some(target.0.clone())
                        }
                        _ => None,
                    });
                match next {
                    Some(name) => names.push(name),
                    None => break,
                }
            }
            let matching: Vec<_> = response
                .answers
                .iter()
                .filter(|r| {
                    names.contains(&r.name)
                        && r.record_type() == rr_type
                        && r.dns_class == request.queries[0].query_class()
                })
                .collect();
            result
                .addresses
                .extend(matching.iter().filter_map(|r| r.data.ip_addr()));
            if !matching.is_empty() || names.len() == 1 {
                return Ok(result);
            }
            name = names.pop().expect("CNAME chain contains the query name");
        }
        Err(DnsError {
            message: "DNS CNAME chain is cyclic or exceeds 16 queries".into(),
            attempts: result.attempts,
        })
    }

    async fn exchange_traced(&self, packet: &[u8]) -> Result<(Vec<u8>, Vec<DnsAttempt>), DnsError> {
        let request = parse_request(packet)?;
        let mut protocols = match self.config.protocol {
            DnsProtocol::Auto => vec![
                DnsProtocol::DohHttp3,
                DnsProtocol::DohHttp2,
                DnsProtocol::Udp,
                DnsProtocol::Tcp,
            ],
            protocol => vec![protocol],
        };
        let mut attempts = Vec::new();
        let mut index = 0;
        while index < protocols.len() {
            let protocol = protocols[index];
            index += 1;
            for &nameserver in &self.config.nameservers {
                let server = if matches!(protocol, DnsProtocol::DohHttp2 | DnsProtocol::DohHttp3) {
                    SocketAddr::new(nameserver.ip(), 443)
                } else {
                    nameserver
                };
                let started = Instant::now();
                let result = timeout(
                    Duration::from_millis(self.config.timeout_ms),
                    self.send(protocol, server, packet, &request),
                )
                .await;
                let result = result
                    .map_err(|_| DnsError::new("DNS attempt timed out"))
                    .and_then(|r| r)
                    .and_then(|bytes| validate_response(&request, bytes));
                let truncated = result
                    .as_ref()
                    .is_ok_and(|(_, message)| message.metadata.truncation);
                let error = match &result {
                    Err(error) => Some(error.message.clone()),
                    Ok(_) if truncated => Some("Truncated DNS response; retry requires TCP".into()),
                    Ok(_) => None,
                };
                attempts.push(DnsAttempt {
                    protocol,
                    server,
                    elapsed_ms: elapsed_ms(started),
                    error,
                });
                if let Ok((bytes, _)) = result {
                    if !truncated {
                        return Ok((bytes, attempts));
                    }
                    if protocol == DnsProtocol::Udp {
                        if !protocols.contains(&DnsProtocol::Tcp) {
                            protocols.push(DnsProtocol::Tcp);
                        }
                        break;
                    }
                }
            }
        }
        Err(DnsError {
            message: "All configured DNS attempts failed".into(),
            attempts,
        })
    }

    async fn send(
        &self,
        protocol: DnsProtocol,
        server: SocketAddr,
        packet: &[u8],
        request: &Message,
    ) -> Result<Vec<u8>, DnsError> {
        match protocol {
            DnsProtocol::Udp => {
                let local = if server.is_ipv4() {
                    "0.0.0.0:0"
                } else {
                    "[::]:0"
                };
                let socket = UdpSocket::bind(local).await.map_err(DnsError::new)?;
                socket.connect(server).await.map_err(DnsError::new)?;
                socket.send(packet).await.map_err(DnsError::new)?;
                let mut bytes = vec![0; MAX_PACKET];
                loop {
                    let length = socket.recv(&mut bytes).await.map_err(DnsError::new)?;
                    // Ignore unrelated datagrams until the outer deadline. Connected UDP also pins peer IP/port.
                    if length >= 2 && bytes[..2] == packet[..2] {
                        return Ok(bytes[..length].to_vec());
                    }
                }
            }
            DnsProtocol::Tcp => {
                let mut stream = TcpStream::connect(server).await.map_err(DnsError::new)?;
                stream
                    .write_u16(packet.len() as u16)
                    .await
                    .map_err(DnsError::new)?;
                stream.write_all(packet).await.map_err(DnsError::new)?;
                let length = stream.read_u16().await.map_err(DnsError::new)?;
                let mut bytes = vec![0; length as usize];
                stream.read_exact(&mut bytes).await.map_err(DnsError::new)?;
                Ok(bytes)
            }
            DnsProtocol::DohHttp2 | DnsProtocol::DohHttp3 => {
                let query = DnsRequest::new(request.clone(), Default::default());
                let host: Arc<str> = "cloudflare-dns.com".into();
                let path: Arc<str> = "/dns-query".into();
                let response = if protocol == DnsProtocol::DohHttp2 {
                    let tls = hickory_net::tls::client_config().map_err(DnsError::new)?;
                    let mut stream =
                        HttpsClientStream::builder(Arc::new(tls), TokioRuntimeProvider::default())
                            .build(server, host, path)
                            .await
                            .map_err(DnsError::new)?;
                    stream.send_message(query).next().await
                } else {
                    let mut stream = H3ClientStream::builder()
                        .build(server, host, path)
                        .await
                        .map_err(DnsError::new)?;
                    stream.send_message(query).next().await
                }
                .ok_or_else(|| DnsError::new("DoH response stream ended without an answer"))?
                .map_err(DnsError::new)?;
                let mut bytes = response.into_buffer();
                if bytes.len() < 12 || bytes[..2] != [0, 0] {
                    return Err(DnsError::new(
                        "DoH response has an invalid DNS ID or header",
                    ));
                }
                bytes[..2].copy_from_slice(&request.metadata.id.to_be_bytes());
                Ok(bytes)
            }
            DnsProtocol::Auto => unreachable!("auto is expanded before sending"),
        }
    }
}

fn parse_request(packet: &[u8]) -> Result<Message, DnsError> {
    if !(12..=MAX_PACKET).contains(&packet.len()) {
        return Err(DnsError::new("Invalid DNS packet length"));
    }
    let message = Message::from_vec(packet).map_err(DnsError::new)?;
    if message.metadata.message_type != MessageType::Query
        || message.metadata.op_code != OpCode::Query
        || message.queries.len() != 1
    {
        return Err(DnsError::new("Expected one ordinary DNS question"));
    }
    if matches!(
        message.queries[0].query_type(),
        RecordType::AXFR | RecordType::IXFR
    ) || message.signature.is_some()
    {
        return Err(DnsError::new(
            "Zone transfers and TSIG-signed DNS requests are not supported",
        ));
    }
    Ok(message)
}

fn validate_response(request: &Message, bytes: Vec<u8>) -> Result<(Vec<u8>, Message), DnsError> {
    let response = Message::from_vec(&bytes).map_err(DnsError::new)?;
    if response.metadata.message_type != MessageType::Response
        || response.metadata.op_code != request.metadata.op_code
        || response.metadata.id != request.metadata.id
        || response.queries != request.queries
    {
        return Err(DnsError::new("DNS response does not match the request"));
    }
    Ok((bytes, response))
}

fn record_result(record: &Record) -> DnsRecord {
    let srv = match &record.data {
        RData::SRV(srv) => Some(DnsSrv {
            priority: srv.priority,
            weight: srv.weight,
            port: srv.port,
            target: srv.target.to_utf8(),
        }),
        _ => None,
    };
    DnsRecord {
        name: record.name.to_utf8(),
        record_type: record.record_type().to_string(),
        ttl: record.ttl,
        data: record.data.to_string(),
        address: record.data.ip_addr(),
        srv,
    }
}

fn elapsed_ms(start: Instant) -> u64 {
    start.elapsed().as_millis().min(u64::MAX as u128) as u64
}

#[cfg(test)]
#[path = "dns_tests.rs"]
mod tests;
