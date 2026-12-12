//! `net.fetch` — HTTP(S) requests to allow-listed hosts only.
//!
//! * `constraints.hosts`: `example.com` (exact), `*.example.com` (subdomains), `*` (any public host; only when listed).
//! * Loopback / private / link-local targets need an exact entry that is visibly local itself: an address in such a
//!   range (`127.0.0.1`, `10.0.0.5:8080`) or a local name (`localhost`, `nas.local`, `build.internal`, `router.lan`,
//!   `printer.home.arpa`, a name without a dot). Wildcards never match them.
//! * Every other name, exactly listed or matched by a wildcard, is public: when it *resolves* to a loopback,
//!   link-local, private or carrier-NAT address the request is refused. Approving `api.vendor.com` approves that
//!   public service, not whatever the name is later pointed at on this computer or its network.
//! * Redirects are followed here (max 5) so every hop is checked against the allow-list again.
use crate::util::*;
use base64::Engine;
use mini_contract::*;
use serde_json::{json, Map, Value};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::OnceLock;
use std::time::Duration;
use ureq::http;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};

pub const MAX_BODY: usize = 10 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_REDIRECTS: usize = 5;
const METHODS: &[&str] = &["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

pub struct NetCap;

// ------------------------------------------------------------------ host matching

struct Pattern {
    wildcard_sub: bool,
    any: bool,
    host: String,
    port: Option<u16>,
}

fn parse_pattern(p: &str) -> Option<Pattern> {
    let p = p.trim().to_ascii_lowercase();
    if p.is_empty() {
        return None;
    }
    if p == "*" {
        return Some(Pattern {
            wildcard_sub: false,
            any: true,
            host: String::new(),
            port: None,
        });
    }
    let (host_part, port) = match p.rsplit_once(':') {
        // not an IPv6 literal
        Some((h, port))
            if !h.contains(':') && port.chars().all(|c| c.is_ascii_digit()) && !port.is_empty() =>
        {
            (h.to_string(), port.parse::<u16>().ok())
        }
        _ => (p.trim_matches(|c| c == '[' || c == ']').to_string(), None),
    };
    if let Some(rest) = host_part.strip_prefix("*.") {
        if rest.is_empty() || rest.contains('*') {
            return None;
        }
        return Some(Pattern {
            wildcard_sub: true,
            any: false,
            host: rest.to_string(),
            port,
        });
    }
    if host_part.contains('*') {
        return None;
    }
    Some(Pattern {
        wildcard_sub: false,
        any: false,
        host: host_part,
        port,
    })
}

pub fn is_private_ip(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => private_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return private_v4(&v4);
            }
            let s = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00 // unique local
                || (s[0] & 0xffc0) == 0xfe80 // link local
                || is_v6_nat64_private(v6)
        }
    }
}

fn is_v6_nat64_private(v6: &Ipv6Addr) -> bool {
    // 64:ff9b::/96 embeds an IPv4 address.
    let s = v6.segments();
    if s[0] == 0x64 && s[1] == 0xff9b && s[2..6] == [0, 0, 0, 0] {
        let o = v6.octets();
        return private_v4(&Ipv4Addr::new(o[12], o[13], o[14], o[15]));
    }
    false
}

fn private_v4(v4: &Ipv4Addr) -> bool {
    let o = v4.octets();
    v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_unspecified()
        || v4.is_broadcast()
        || v4.is_multicast()
        || o[0] == 0
        || (o[0] == 100 && (o[1] & 0xc0) == 64) // CGNAT 100.64/10
        || (o[0] == 192 && o[1] == 0 && o[2] == 0) // IETF protocol assignments
        || o[0] >= 240
}

/// A host that is visibly local as written: an IP literal in a non-public range, `localhost`, a name under
/// `.localhost`, `.local`, `.internal`, `.lan` or `.home.arpa`, or a name without a dot (`nas`, `intranet`),
/// which only a local resolver can answer.
pub fn is_local_host(host: &str) -> bool {
    let h = host.trim_end_matches('.').to_ascii_lowercase();
    if let Ok(ip) = h.parse::<IpAddr>() {
        return is_private_ip(&ip);
    }
    const LOCAL_SUFFIXES: &[&str] = &[".localhost", ".local", ".internal", ".lan", ".home.arpa"];
    !h.is_empty() && (!h.contains('.') || LOCAL_SUFFIXES.iter().any(|s| h.ends_with(s)))
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Verdict {
    /// Matched (exactly or by a wildcard) and not visibly local: the addresses it resolves to must not be private.
    Public,
    /// A visibly local host ([`is_local_host`]) listed by an exact entry: reached directly, with no resolver guard.
    Local,
    Denied,
}

/// Decide whether `host:port` may be requested under the grant's `hosts`.
pub fn check_host(hosts: &[String], host: &str, port: Option<u16>) -> Verdict {
    let host = host
        .trim_matches(|c| c == '[' || c == ']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if host.is_empty() {
        return Verdict::Denied;
    }
    let local = is_local_host(&host);
    let pats: Vec<Pattern> = hosts.iter().filter_map(|h| parse_pattern(h)).collect();
    let port_ok = |p: &Pattern| p.port.is_none() || p.port == port;
    if pats
        .iter()
        .any(|p| !p.any && !p.wildcard_sub && p.host == host && port_ok(p))
    {
        // What the person approved is what the entry says. Only an entry that is local as written opens
        // loopback and private addresses; any other exact name is held to public addresses like a wildcard match.
        return if local { Verdict::Local } else { Verdict::Public };
    }
    if local {
        return Verdict::Denied;
    }
    let ok = pats.iter().any(|p| {
        port_ok(p)
            && (p.any
                || (p.wildcard_sub
                    && host.len() > p.host.len() + 1
                    && host.ends_with(&p.host)
                    && host[..host.len() - p.host.len()].ends_with('.')))
    });
    if ok {
        Verdict::Public
    } else {
        Verdict::Denied
    }
}

// ------------------------------------------------------------------ agents

/// Refuses to connect to private addresses (DNS rebinding / public names that resolve inward).
#[derive(Debug, Default)]
pub(crate) struct GuardResolver(DefaultResolver);

/// Names tests point at an address of their choice, standing in for DNS.
#[cfg(test)]
pub(crate) static TEST_HOSTS: std::sync::Mutex<Vec<(String, IpAddr)>> = std::sync::Mutex::new(Vec::new());

#[cfg(test)]
fn test_host(host: &str) -> Option<IpAddr> {
    lock(&TEST_HOSTS).iter().find(|(h, _)| h.eq_ignore_ascii_case(host)).map(|(_, ip)| *ip)
}

/// A proxy resolves the name itself, so [`GuardResolver`] is never asked. Look the name up here as well and
/// refuse when any answer is private: a proxy on this computer or network would reach it. A name that does not
/// resolve here is left to the proxy.
fn refuse_private_behind_proxy(agent: &ureq::Agent, t: &Target) -> MiniResult<()> {
    let proxied = agent.config().proxy().is_some_and(|p| !p.is_no_proxy(&t.uri));
    if !proxied {
        return Ok(());
    }
    let host = t.host.trim_matches(|c| c == '[' || c == ']');
    #[cfg(test)]
    let faked = test_host(host).map(|ip| vec![ip]);
    #[cfg(not(test))]
    let faked: Option<Vec<IpAddr>> = None;
    let ips = match faked {
        Some(ips) => ips,
        None => {
            let port = t.uri.port_u16().unwrap_or(443);
            std::net::ToSocketAddrs::to_socket_addrs(&(host, port)).map(|a| a.map(|a| a.ip()).collect()).unwrap_or_default()
        }
    };
    if ips.iter().any(is_private_ip) {
        return Err(MiniError::forbidden(format!("`{}` resolves to a private network address", t.host)));
    }
    Ok(())
}

impl Resolver for GuardResolver {
    fn resolve(
        &self,
        uri: &http::Uri,
        config: &ureq::config::Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, ureq::Error> {
        #[cfg(test)]
        if let Some(ip) = uri.host().and_then(test_host) {
            if is_private_ip(&ip) {
                return Err(ureq::Error::Io(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "private network address blocked")));
            }
        }
        let addrs = self.0.resolve(uri, config, timeout)?;
        // When a proxy is configured the resolver is asked about the proxy itself; do not block that.
        if config
            .proxy()
            .map(|p| p.host().eq_ignore_ascii_case(uri.host().unwrap_or("")))
            .unwrap_or(false)
        {
            return Ok(addrs);
        }
        let mut out = self.0.empty();
        for a in addrs.iter() {
            if !is_private_ip(&a.ip()) {
                out.push(*a);
            }
        }
        if out.is_empty() {
            return Err(ureq::Error::Io(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "private network address blocked",
            )));
        }
        Ok(out)
    }
}

fn base_config(proxy_from_env: bool) -> ureq::config::ConfigBuilder<ureq::typestate::AgentScope> {
    let b = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(0)
        .timeout_global(Some(TIMEOUT))
        .user_agent("Mini/0.1");
    if proxy_from_env {
        b
    } else {
        b.proxy(None)
    }
}

fn agent_guarded() -> &'static ureq::Agent {
    static A: OnceLock<ureq::Agent> = OnceLock::new();
    A.get_or_init(|| {
        ureq::Agent::with_parts(
            base_config(true).build(),
            DefaultConnector::default(),
            GuardResolver::default(),
        )
    })
}
/// Never goes through a proxy: loopback and LAN targets are reached directly.
fn agent_local() -> &'static ureq::Agent {
    static A: OnceLock<ureq::Agent> = OnceLock::new();
    A.get_or_init(|| base_config(false).build().into())
}

// ------------------------------------------------------------------ request

struct Target {
    uri: http::Uri,
    host: String,
    verdict: Verdict,
}

fn parse_target(url: &str, hosts: &[String]) -> MiniResult<Target> {
    let uri: http::Uri = url
        .parse()
        .map_err(|_| MiniError::invalid("`url` is not a valid URL"))?;
    match uri.scheme_str() {
        Some("http") | Some("https") => {}
        _ => return Err(MiniError::invalid("only http and https URLs are allowed")),
    }
    let auth = uri
        .authority()
        .ok_or_else(|| MiniError::invalid("`url` has no host"))?;
    if auth.as_str().contains('@') {
        return Err(MiniError::invalid(
            "URLs with a user name or password are not allowed",
        ));
    }
    let host = auth.host().to_string();
    let port = auth.port_u16().or(if uri.scheme_str() == Some("https") {
        Some(443)
    } else {
        Some(80)
    });
    let verdict = check_host(hosts, &host, port);
    if verdict == Verdict::Denied {
        let msg = if is_local_host(&host) {
            format!(
                "`{host}` is a local or private address; the app's grant must list exactly that address or name"
            )
        } else {
            format!("`{host}` is not one of the hosts this app may contact")
        };
        return Err(MiniError::forbidden(msg));
    }
    Ok(Target { uri, host, verdict })
}

fn hosts_of(constraints: &Value) -> Vec<String> {
    constraints
        .get("hosts")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

struct Resp {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

fn send_once(
    method: &str,
    t: &Target,
    headers: &[(String, String)],
    body: &[u8],
) -> MiniResult<(Resp, Option<String>)> {
    let agent = match t.verdict {
        Verdict::Local => agent_local(),
        _ => {
            let agent = agent_guarded();
            refuse_private_behind_proxy(agent, t)?;
            agent
        }
    };
    let mut b = http::Request::builder().method(method).uri(t.uri.clone());
    for (k, v) in headers {
        b = b.header(k.as_str(), v.as_str());
    }
    let res = if body.is_empty() && matches!(method, "GET" | "HEAD" | "DELETE" | "OPTIONS") {
        agent.run(
            b.body(())
                .map_err(|e| MiniError::invalid(format!("bad request: {e}")))?,
        )
    } else {
        agent.run(
            b.body(body.to_vec())
                .map_err(|e| MiniError::invalid(format!("bad request: {e}")))?,
        )
    };
    let mut resp = res.map_err(|e| map_ureq_err(e, &t.host))?;
    let status = resp.status().as_u16();
    let location = resp
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .map(String::from);
    let mut hdrs: Vec<(String, String)> = Vec::new();
    for (k, v) in resp.headers() {
        let v = String::from_utf8_lossy(v.as_bytes()).into_owned();
        hdrs.push((k.as_str().to_ascii_lowercase(), v));
    }
    let data = if method == "HEAD" {
        Vec::new()
    } else {
        resp.body_mut()
            .with_config()
            .limit(MAX_BODY as u64 + 1)
            .read_to_vec()
            .map_err(|e| match e {
                ureq::Error::BodyExceedsLimit(_) => MiniError::new(
                    ErrorCode::UpstreamError,
                    "the response is larger than 10 MB",
                ),
                other => map_ureq_err(other, &t.host),
            })?
    };
    if data.len() > MAX_BODY {
        return Err(MiniError::new(
            ErrorCode::UpstreamError,
            "the response is larger than 10 MB",
        ));
    }
    Ok((
        Resp {
            status,
            headers: hdrs,
            body: data,
        },
        location,
    ))
}

fn map_ureq_err(e: ureq::Error, host: &str) -> MiniError {
    let s = e.to_string();
    if s.contains("private network address blocked") {
        return MiniError::forbidden(format!("`{host}` resolves to a private network address"));
    }
    match e {
        ureq::Error::Timeout(_) => MiniError::new(
            ErrorCode::Timeout,
            format!("`{host}` did not answer within 30 seconds"),
        ),
        other => MiniError::new(
            ErrorCode::UpstreamError,
            format!("could not reach `{host}`: {other}"),
        ),
    }
}

/// Resolve a `Location` header against the URL it came from.
fn join_location(base: &http::Uri, loc: &str) -> Option<String> {
    if loc.starts_with("http://") || loc.starts_with("https://") {
        return Some(loc.to_string());
    }
    let scheme = base.scheme_str()?;
    let auth = base.authority()?.as_str();
    if let Some(rest) = loc.strip_prefix("//") {
        return Some(format!("{scheme}://{rest}"));
    }
    if loc.starts_with('/') {
        return Some(format!("{scheme}://{auth}{loc}"));
    }
    let path = base.path();
    let dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    Some(format!("{scheme}://{auth}{dir}/{loc}"))
}

fn run(call: CapCall) -> MiniResult<Value> {
    let args = &call.args;
    let hosts = hosts_of(&call.constraints);
    let mut method = opt_str(args, "method")
        .unwrap_or("GET")
        .to_ascii_uppercase();
    if !METHODS.contains(&method.as_str()) {
        return Err(MiniError::invalid(format!(
            "`method` must be one of {}",
            METHODS.join(", ")
        )));
    }
    let url = arg_str(args, "url")?.to_string();
    let mut target = parse_target(&url, &hosts)?;

    let mut headers: Vec<(String, String)> = Vec::new();
    match args.get("headers") {
        None | Some(Value::Null) => {}
        Some(Value::Object(m)) => {
            for (k, v) in m {
                let v = v
                    .as_str()
                    .ok_or_else(|| MiniError::invalid("header values must be strings"))?;
                let lk = k.to_ascii_lowercase();
                if matches!(
                    lk.as_str(),
                    "host" | "content-length" | "transfer-encoding" | "connection" | "upgrade"
                ) {
                    continue;
                }
                if http::HeaderName::from_bytes(k.as_bytes()).is_err()
                    || http::HeaderValue::from_str(v).is_err()
                {
                    return Err(MiniError::invalid(format!("`{k}` is not a valid header")));
                }
                headers.push((k.clone(), v.to_string()));
            }
        }
        Some(_) => return Err(MiniError::invalid("`headers` must be an object")),
    }
    let mut body: Vec<u8> = match (opt_str(args, "body"), opt_str(args, "bodyBase64")) {
        (Some(_), Some(_)) => {
            return Err(MiniError::invalid(
                "pass either `body` or `bodyBase64`, not both",
            ))
        }
        (Some(b), None) => b.as_bytes().to_vec(),
        (None, Some(b)) => base64::engine::general_purpose::STANDARD
            .decode(b)
            .map_err(|_| MiniError::invalid("`bodyBase64` is not valid base64"))?,
        (None, None) => Vec::new(),
    };
    if body.len() > MAX_BODY {
        return Err(MiniError::invalid("request body is larger than 10 MB"));
    }

    let mut hops = 0;
    let (resp, final_url) = loop {
        let (resp, location) = send_once(&method, &target, &headers, &body)?;
        let redirect = matches!(resp.status, 301 | 302 | 303 | 307 | 308);
        match (redirect, location) {
            (true, Some(loc)) if hops < MAX_REDIRECTS => {
                hops += 1;
                let next = join_location(&target.uri, &loc)
                    .ok_or_else(|| MiniError::new(ErrorCode::UpstreamError, "bad redirect"))?;
                let next_t = parse_target(&next, &hosts).map_err(|e| {
                    MiniError::new(
                        e.code,
                        format!(
                            "redirected to a place this app may not contact: {}",
                            e.message
                        ),
                    )
                })?;
                if next_t.host != target.host {
                    headers.retain(|(k, _)| {
                        !matches!(
                            k.to_ascii_lowercase().as_str(),
                            "authorization" | "cookie" | "proxy-authorization"
                        )
                    });
                }
                if resp.status == 303 || (matches!(resp.status, 301 | 302) && method == "POST") {
                    method = if method == "HEAD" {
                        "HEAD".into()
                    } else {
                        "GET".into()
                    };
                    body.clear();
                }
                target = next_t;
            }
            _ => break (resp, target.uri.to_string()),
        }
    };

    let mut hmap = Map::new();
    for (k, v) in resp.headers {
        match hmap.get_mut(&k) {
            Some(Value::String(existing)) => {
                existing.push_str(", ");
                existing.push_str(&v);
            }
            _ => {
                hmap.insert(k, Value::String(v));
            }
        }
    }
    let mut out = json!({ "status": resp.status, "headers": hmap, "url": final_url });
    match String::from_utf8(resp.body) {
        Ok(s) => out["body"] = Value::String(s),
        Err(e) => {
            out["bodyBase64"] =
                Value::String(base64::engine::general_purpose::STANDARD.encode(e.into_bytes()))
        }
    }
    Ok(out)
}

impl Capability for NetCap {
    fn id(&self) -> &'static str {
        "net.fetch"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["request"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::External
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            if call.op != "request" {
                return Err(unknown_op("net.fetch", &call.op));
            }
            json(blocking(move || run(call)).await?)
        })
    }
}
