//! Requests to other portals: key fetches and deliveries (docs/design/company-and-federation.md § 3, Identity).
//!
//! A portal's host comes from an address any member typed, so every request is guarded against server-side request
//! forgery: HTTPS only, no redirects, no proxy, small answers, and the name is resolved here and refused when any address
//! it resolves to is loopback, private, link-local (cloud metadata), shared, multicast or otherwise not public. The check
//! runs on the addresses the connection then uses, so a name cannot pass the check and connect elsewhere. With
//! `--federation-insecure-local` (tests on one machine) plain HTTP and local addresses are allowed.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::time::Duration;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};

/// A delivery's whole request.
pub const TIMEOUT: Duration = Duration::from_secs(10);
/// A peer's well-known document: asked for by unverified requests, so it may not hold a thread for long.
pub const KEY_FETCH_TIMEOUT: Duration = Duration::from_secs(5);
/// The most a peer's answer may be (its well-known document or an inbox reply).
pub const MAX_ANSWER_BYTES: u64 = 64 * 1024;

fn v4_public(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(a == 0                                   // "this network"
        || a == 10                             // private
        || a == 127                            // loopback
        || (a == 100 && (64..128).contains(&b)) // shared address space (carrier NAT, some cloud metadata)
        || (a == 169 && b == 254)              // link-local, cloud metadata
        || (a == 172 && (16..32).contains(&b)) // private
        || (a == 192 && b == 0 && c == 0)      // IETF protocol assignments
        || (a == 192 && b == 0 && c == 2)      // documentation
        || (a == 192 && b == 168)              // private
        || (a == 198 && (b == 18 || b == 19))  // benchmarking
        || (a == 198 && b == 51 && c == 100)   // documentation
        || (a == 203 && b == 0 && c == 113)    // documentation
        || a >= 224) // multicast, reserved, broadcast
}

/// A public unicast address: what a peer portal may resolve to.
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4_public(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return v4_public(v4);
            }
            let s = v6.segments();
            let embedded = |hi: usize| Ipv4Addr::new((s[hi] >> 8) as u8, s[hi] as u8, (s[hi + 1] >> 8) as u8, s[hi + 1] as u8);
            match s[0] {
                // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) reach the IPv4 address they carry
                0x0064 if s[1] == 0xff9b && s[2..6] == [0, 0, 0, 0] => v4_public(embedded(6)),
                0x2002 => v4_public(embedded(1)),
                0x2001 if s[1] < 0x0200 || s[1] == 0x0db8 => false, // Teredo, ORCHID, benchmarking, documentation
                x if x & 0xe000 == 0x2000 => v6 != Ipv6Addr::UNSPECIFIED, // global unicast 2000::/3
                _ => false, // ::, ::1, IPv4-compatible, ULA (fc00::/7), link-local, site-local, multicast, discard
            }
        }
    }
}

/// [`DefaultResolver`], refusing a name when any address it resolves to is not public.
#[derive(Debug, Default)]
pub struct GuardedResolver {
    allow_local: bool,
    inner: DefaultResolver,
}

impl Resolver for GuardedResolver {
    fn resolve(&self, uri: &ureq::http::Uri, config: &ureq::config::Config, timeout: NextTimeout) -> Result<ResolvedSocketAddrs, ureq::Error> {
        let addrs = self.inner.resolve(uri, config, timeout)?;
        if !self.allow_local {
            if let Some(bad) = addrs.iter().find(|a| !is_public(a.ip())) {
                tracing::warn!(host = ?uri.host(), ip = %bad.ip(), "federation: refused a peer that resolves to a non-public address");
                return Err(ureq::Error::Io(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "the portal resolves to an address that is not public")));
            }
        }
        Ok(addrs)
    }
}

/// The agent every federation request uses, cached and pooled by `(allow_local, timeout_ms)`.
pub fn agent(allow_local: bool, timeout: Duration) -> ureq::Agent {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    static AGENTS: OnceLock<Mutex<HashMap<(bool, u64), ureq::Agent>>> = OnceLock::new();
    let key = (allow_local, timeout.as_millis() as u64);
    let cache = AGENTS.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(g) = cache.lock() {
        if let Some(a) = g.get(&key) {
            return a.clone();
        }
    }
    let config = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .https_only(!allow_local)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .proxy(None)
        .timeout_global(Some(timeout))
        .max_response_header_size(16 * 1024)
        .build();
    let a = ureq::Agent::with_parts(config, DefaultConnector::new(), GuardedResolver { allow_local, inner: DefaultResolver::default() });
    if let Ok(mut g) = cache.lock() {
        if g.len() < 32 {
            g.insert(key, a.clone());
        }
    }
    a
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_unicast_addresses_pass() {
        for ok in ["1.1.1.1", "8.8.8.8", "93.184.216.34", "2606:4700:4700::1111", "2a00:1450:4001:80b::200e", "::ffff:1.1.1.1", "64:ff9b::808:808"] {
            assert!(is_public(ok.parse().unwrap()), "{ok}");
        }
        for bad in [
            "127.0.0.1", "127.8.9.10", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.100.100.200",
            "100.64.0.1", "0.0.0.0", "255.255.255.255", "224.0.0.1", "192.0.2.1", "198.18.0.1", "192.0.0.170", "::1", "::",
            "fd00:ec2::254", "fe80::1", "fc00::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "::127.0.0.1",
            "2002:7f00:1::", "2002:a9fe:a9fe::", "64:ff9b::7f00:1", "2001:db8::1", "2001::1", "fec0::1",
        ] {
            assert!(!is_public(bad.parse().unwrap()), "{bad}");
        }
    }

    #[test]
    fn the_agent_refuses_a_loopback_peer_unless_told_otherwise() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            use std::io::{Read, Write};
            for s in l.incoming().take(1) {
                let mut s = s.unwrap();
                let mut buf = [0u8; 1024];
                let _ = s.read(&mut buf);
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok");
            }
        });
        let e = agent(false, TIMEOUT).get(&format!("https://localhost:{port}/")).call().unwrap_err();
        assert!(e.to_string().contains("not public"), "{e}");
        assert!(agent(false, TIMEOUT).get(&format!("http://example.com:{port}/")).call().is_err(), "plain HTTP is refused");
        let r = agent(true, TIMEOUT).get(&format!("http://127.0.0.1:{port}/")).call().unwrap();
        assert_eq!(r.status().as_u16(), 200);
    }

    /// TLS through the guarded resolver: run with `--ignored` where the internet is reachable.
    #[test]
    #[ignore = "needs the internet"]
    fn a_public_https_peer_is_reached() {
        let r = agent(false, TIMEOUT).get("https://www.rfc-editor.org/rfc/rfc9421.txt").call().unwrap();
        assert_eq!(r.status().as_u16(), 200);
    }
}
