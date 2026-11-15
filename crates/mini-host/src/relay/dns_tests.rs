use super::*;
use hickory_net::proto::rr::rdata::{A, AAAA, CNAME, SRV, TXT};
use std::net::{Ipv4Addr, Ipv6Addr};
use tokio::net::TcpListener;

fn engine(protocol: DnsProtocol, nameservers: Vec<SocketAddr>) -> DnsEngine {
    DnsEngine::new(DnsConfig {
        protocol,
        nameservers,
        timeout_ms: 200,
    })
    .unwrap()
}

fn question(rr_type: RecordType) -> Message {
    let mut message = Message::query();
    message.metadata.id = 0xbeef;
    message.metadata.recursion_desired = true;
    message.add_query(Query::query(
        Name::from_str("example.com.").unwrap(),
        rr_type,
    ));
    message
}

fn answer(request: &Message, data: RData) -> Message {
    let mut response = Message::response(request.metadata.id, OpCode::Query);
    response.queries = request.queries.clone();
    response.add_answer(Record::from_rdata(
        request.queries[0].name().clone(),
        60,
        data,
    ));
    response
}

#[test]
fn config_and_protocol_contract() {
    for (value, protocol) in [
        ("auto", DnsProtocol::Auto),
        ("udp", DnsProtocol::Udp),
        ("tcp", DnsProtocol::Tcp),
        ("doh", DnsProtocol::DohHttp2),
        ("http3", DnsProtocol::DohHttp3),
    ] {
        let config: DnsConfig =
            serde_json::from_value(serde_json::json!({"protocol": value})).unwrap();
        assert_eq!(config.protocol, protocol);
        assert_eq!(serde_json::to_value(protocol).unwrap(), value);
    }
    assert!(DnsEngine::new(DnsConfig {
        timeout_ms: 0,
        ..Default::default()
    })
    .is_err());
    assert!(DnsEngine::new(DnsConfig {
        nameservers: vec![],
        ..Default::default()
    })
    .is_err());
    let capabilities = capabilities();
    assert!(capabilities.iter().all(|c| c.available));
    assert!(
        capabilities
            .iter()
            .find(|c| c.protocol == DnsProtocol::DohHttp3)
            .unwrap()
            .encrypted
    );
    assert!(!capabilities[0].encrypted);
}

#[tokio::test]
async fn rejects_bad_queries_without_network() {
    let dns = engine(
        DnsProtocol::Udp,
        vec![SocketAddr::from(([127, 0, 0, 1], 9))],
    );
    assert!(dns.exchange(&[0; 3]).await.unwrap_err().attempts.is_empty());
    assert!(dns.query("", "A").await.is_err());
    assert!(dns
        .query("example.com..", "A")
        .await
        .unwrap_err()
        .attempts
        .is_empty());
    assert!(dns.query("example.com", "AXFR").await.is_err());
    let mut request = question(RecordType::A);
    request.metadata.message_type = MessageType::Response;
    assert!(dns.exchange(&request.to_vec().unwrap()).await.is_err());
}

#[tokio::test]
async fn udp_ignores_wrong_id_and_preserves_txt_and_negative_answers() {
    let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let dns = engine(DnsProtocol::Udp, vec![socket.local_addr().unwrap()]);
    let server = tokio::spawn(async move {
        let mut buf = [0; 2048];
        let (len, peer) = socket.recv_from(&mut buf).await.unwrap();
        let request = Message::from_vec(&buf[..len]).unwrap();
        assert_eq!(request.queries[0].query_type(), RecordType::TXT);
        let mut response = answer(
            &request,
            RData::TXT(TXT::new(vec!["arbitrary text".into()])),
        );
        response.metadata.id ^= 1;
        socket
            .send_to(&response.to_vec().unwrap(), peer)
            .await
            .unwrap();
        response.metadata.id = request.metadata.id;
        socket
            .send_to(&response.to_vec().unwrap(), peer)
            .await
            .unwrap();
        let (len, peer) = socket.recv_from(&mut buf).await.unwrap();
        let request = Message::from_vec(&buf[..len]).unwrap();
        let mut response = Message::response(request.metadata.id, OpCode::Query);
        response.queries = request.queries;
        response.metadata.response_code = ResponseCode::NXDomain;
        socket
            .send_to(&response.to_vec().unwrap(), peer)
            .await
            .unwrap();
    });
    let query = question(RecordType::TXT).to_vec().unwrap();
    let response = Message::from_vec(&dns.exchange(&query).await.unwrap()).unwrap();
    assert_eq!(response.metadata.id, 0xbeef);
    assert_eq!(
        response.answers[0].data,
        RData::TXT(TXT::new(vec!["arbitrary text".into()]))
    );
    let negative = dns.query("missing.example.com", "A").await.unwrap();
    assert_eq!(negative.response_code, 3);
    assert!(negative.addresses.is_empty());
    assert_eq!(negative.attempts.len(), 1);
    server.await.unwrap();
}

#[tokio::test]
async fn tcp_reads_fragmented_frames_and_returns_structured_srv() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let dns = engine(DnsProtocol::Tcp, vec![listener.local_addr().unwrap()]);
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let size = stream.read_u16().await.unwrap();
        let mut buf = vec![0; size as usize];
        stream.read_exact(&mut buf).await.unwrap();
        let request = Message::from_vec(&buf).unwrap();
        let response = answer(
            &request,
            RData::SRV(SRV::new(
                1,
                5,
                7844,
                Name::from_str("edge.example.com.").unwrap(),
            )),
        )
        .to_vec()
        .unwrap();
        stream.write_u16(response.len() as u16).await.unwrap();
        for bytes in response.chunks(3) {
            stream.write_all(bytes).await.unwrap();
        }
    });
    let result = dns
        .query("_v2-origintunneld._tcp.argotunnel.com", "SRV")
        .await
        .unwrap();
    let srv = result.records[0].srv.as_ref().unwrap();
    assert_eq!(srv.target, "edge.example.com.");
    assert_eq!(srv.port, 7844);
    assert_eq!(result.protocols, vec![DnsProtocol::Tcp]);
    server.await.unwrap();
}

#[tokio::test]
async fn truncated_udp_retries_tcp_and_reports_actual_transport() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let udp = UdpSocket::bind(address).await.unwrap();
    let dns = engine(DnsProtocol::Udp, vec![address]);
    let server = tokio::spawn(async move {
        let mut buf = [0; 2048];
        let (len, peer) = udp.recv_from(&mut buf).await.unwrap();
        let request = Message::from_vec(&buf[..len]).unwrap();
        let mut response = Message::response(request.metadata.id, OpCode::Query);
        response.queries = request.queries;
        response.metadata.truncation = true;
        udp.send_to(&response.to_vec().unwrap(), peer)
            .await
            .unwrap();
        let (mut stream, _) = listener.accept().await.unwrap();
        let size = stream.read_u16().await.unwrap();
        stream.read_exact(&mut buf[..size as usize]).await.unwrap();
        let request = Message::from_vec(&buf[..size as usize]).unwrap();
        let response = answer(&request, RData::A(A(Ipv4Addr::new(192, 0, 2, 1))))
            .to_vec()
            .unwrap();
        stream.write_u16(response.len() as u16).await.unwrap();
        stream.write_all(&response).await.unwrap();
    });
    let result = dns.query("example.com", "A").await.unwrap();
    assert_eq!(
        result.addresses,
        vec![IpAddr::V4(Ipv4Addr::new(192, 0, 2, 1))]
    );
    assert_eq!(result.protocols, vec![DnsProtocol::Tcp]);
    assert_eq!(result.attempts.len(), 2);
    assert!(result.attempts[0]
        .error
        .as_ref()
        .unwrap()
        .contains("Truncated"));
    server.await.unwrap();
}

#[tokio::test]
async fn timeout_fails_over_to_second_nameserver() {
    let silent = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let working = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let dns = engine(
        DnsProtocol::Udp,
        vec![silent.local_addr().unwrap(), working.local_addr().unwrap()],
    );
    let server = tokio::spawn(async move {
        let mut buf = [0; 2048];
        let (len, peer) = working.recv_from(&mut buf).await.unwrap();
        let request = Message::from_vec(&buf[..len]).unwrap();
        let response = answer(&request, RData::AAAA(AAAA(Ipv6Addr::LOCALHOST)));
        working
            .send_to(&response.to_vec().unwrap(), peer)
            .await
            .unwrap();
    });
    let result = dns.query("example.com", "AAAA").await.unwrap();
    assert_eq!(result.addresses, vec![IpAddr::V6(Ipv6Addr::LOCALHOST)]);
    assert_eq!(result.attempts.len(), 2);
    assert_eq!(
        result.attempts[0].error.as_deref(),
        Some("DNS attempt timed out")
    );
    server.await.unwrap();
}

#[test]
fn rejects_mismatched_question_even_when_id_matches() {
    let request = question(RecordType::A);
    let mut response = answer(&request, RData::A(A(Ipv4Addr::LOCALHOST)));
    response.queries = vec![Query::query(
        Name::from_str("attacker.example.").unwrap(),
        RecordType::A,
    )];
    assert!(validate_response(&request, response.to_vec().unwrap()).is_err());
}

#[tokio::test]
async fn resolution_filters_unrelated_addresses_and_combines_families() {
    let udp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let dns = engine(DnsProtocol::Udp, vec![udp.local_addr().unwrap()]);
    let server = tokio::spawn(async move {
        let mut buf = [0; 2048];
        for _ in 0..2 {
            let (len, peer) = udp.recv_from(&mut buf).await.unwrap();
            let request = Message::from_vec(&buf[..len]).unwrap();
            let alias = Name::from_str("alias.example.com.").unwrap();
            let mut response = answer(&request, RData::CNAME(CNAME(alias.clone())));
            let data = match request.queries[0].query_type() {
                RecordType::A => RData::A(A(Ipv4Addr::new(192, 0, 2, 9))),
                _ => RData::AAAA(AAAA(Ipv6Addr::LOCALHOST)),
            };
            response.add_answer(Record::from_rdata(alias, 30, data));
            response.add_answer(Record::from_rdata(
                Name::from_str("unrelated.example.").unwrap(),
                30,
                RData::A(A(Ipv4Addr::LOCALHOST)),
            ));
            udp.send_to(&response.to_vec().unwrap(), peer)
                .await
                .unwrap();
        }
    });
    let result = dns.resolve("example.com").await.unwrap();
    assert_eq!(result.addresses.len(), 2);
    assert!(!result.addresses.contains(&IpAddr::V4(Ipv4Addr::LOCALHOST)));
    assert_eq!(result.protocols, vec![DnsProtocol::Udp]);
    server.await.unwrap();
}

#[tokio::test]
async fn follows_cname_only_answers_and_does_not_accept_nxdomain_addresses() {
    let udp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let dns = engine(DnsProtocol::Udp, vec![udp.local_addr().unwrap()]);
    let server = tokio::spawn(async move {
        let mut buf = [0; 2048];
        for index in 0..3 {
            let (len, peer) = udp.recv_from(&mut buf).await.unwrap();
            let request = Message::from_vec(&buf[..len]).unwrap();
            let mut response = if index == 0 {
                answer(
                    &request,
                    RData::CNAME(CNAME(Name::from_str("alias.example.com.").unwrap())),
                )
            } else {
                answer(&request, RData::A(A(Ipv4Addr::LOCALHOST)))
            };
            if index == 1 {
                assert_eq!(request.queries[0].name().to_utf8(), "alias.example.com.");
            }
            if index == 2 {
                response.metadata.response_code = ResponseCode::NXDomain;
            }
            udp.send_to(&response.to_vec().unwrap(), peer)
                .await
                .unwrap();
        }
    });
    let result = dns.query("example.com", "A").await.unwrap();
    assert_eq!(result.addresses, vec![IpAddr::V4(Ipv4Addr::LOCALHOST)]);
    assert_eq!(result.attempts.len(), 2);
    let negative = dns.query("invalid.example.com", "A").await.unwrap();
    assert!(negative.addresses.is_empty());
    assert_eq!(negative.response_code, 3);
    server.await.unwrap();
}

#[tokio::test]
async fn auto_falls_back_after_encrypted_transports_fail() {
    let udp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let dns = engine(DnsProtocol::Auto, vec![udp.local_addr().unwrap()]);
    let server = tokio::spawn(async move {
        let mut buf = [0; 2048];
        let (len, peer) = udp.recv_from(&mut buf).await.unwrap();
        let request = Message::from_vec(&buf[..len]).unwrap();
        let response = answer(&request, RData::A(A(Ipv4Addr::LOCALHOST)));
        udp.send_to(&response.to_vec().unwrap(), peer)
            .await
            .unwrap();
    });
    let result = dns.query("example.com", "A").await.unwrap();
    assert_eq!(result.protocols, vec![DnsProtocol::Udp]);
    assert_eq!(
        result
            .attempts
            .iter()
            .map(|a| a.protocol)
            .collect::<Vec<_>>(),
        vec![
            DnsProtocol::DohHttp3,
            DnsProtocol::DohHttp2,
            DnsProtocol::Udp
        ]
    );
    assert!(result.attempts[..2].iter().all(|a| a.error.is_some()));
    server.await.unwrap();
}

#[tokio::test]
async fn explicit_http3_never_falls_back_to_plaintext() {
    let udp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let dns = engine(DnsProtocol::DohHttp3, vec![udp.local_addr().unwrap()]);
    let error = dns.query("example.com", "A").await.unwrap_err();
    assert_eq!(error.attempts.len(), 1);
    assert_eq!(error.attempts[0].protocol, DnsProtocol::DohHttp3);
    assert!(timeout(Duration::from_millis(20), udp.recv(&mut [0; 2048]))
        .await
        .is_err());
}

#[tokio::test]
async fn cyclic_cname_queries_stop_and_retain_attempts() {
    let udp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let dns = engine(DnsProtocol::Udp, vec![udp.local_addr().unwrap()]);
    let server = tokio::spawn(async move {
        let mut buf = [0; 2048];
        for target in ["alias.example.com.", "example.com."] {
            let (len, peer) = udp.recv_from(&mut buf).await.unwrap();
            let request = Message::from_vec(&buf[..len]).unwrap();
            let response = answer(
                &request,
                RData::CNAME(CNAME(Name::from_str(target).unwrap())),
            );
            udp.send_to(&response.to_vec().unwrap(), peer)
                .await
                .unwrap();
        }
    });
    let error = dns.query("example.com", "A").await.unwrap_err();
    assert!(error.message.contains("cyclic"));
    assert_eq!(error.attempts.len(), 2);
    server.await.unwrap();
}

// Opt-in live verification: no WARP state changes, only queries to Cloudflare public DNS.
#[tokio::test]
#[ignore = "requires network access to Cloudflare UDP/TCP 53 and HTTPS/QUIC 443"]
async fn cloudflare_live_all_protocols() {
    for protocol in [
        DnsProtocol::Udp,
        DnsProtocol::Tcp,
        DnsProtocol::DohHttp2,
        DnsProtocol::DohHttp3,
        DnsProtocol::Auto,
    ] {
        let dns = DnsEngine::new(DnsConfig {
            protocol,
            timeout_ms: 3_000,
            ..Default::default()
        })
        .unwrap();
        let result = dns
            .resolve("example.com")
            .await
            .unwrap_or_else(|error| panic!("{protocol:?}: {error:?}"));
        assert!(!result.addresses.is_empty());
        if protocol != DnsProtocol::Auto {
            assert!(result.protocols.contains(&protocol));
        }
        eprintln!(
            "{protocol:?}: {:?}, {}ms",
            result.protocols, result.elapsed_ms
        );
    }
}
