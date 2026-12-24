//! `net.fetch` — HTTP(S) requests to allow-listed hosts only.
//!
//! * `constraints.hosts`: `example.com` (exact), `*.example.com` (subdomains), `*` (any public host; only when listed).
//! * Loopback / private / link-local targets need an exact entry (`127.0.0.1`, `localhost`, `10.0.0.5:8080`);
//!   wildcards never match them, and a wildcard-matched name that *resolves* to such an address is refused.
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

#[inline]
fn ends_with_ascii_ci(s: &str, suffix: &str) -> bool {
    s.len() >= suffix.len()
        && s.as_bytes()[s.len() - suffix.len()..].eq_ignore_ascii_case(suffix.as_bytes())
}

struct PatternRef<'a> {
    wildcard_sub: bool,
    any: bool,
    host: &'a str,
    port: Option<u16>,
}

fn parse_pattern_ref(p: &str) -> Option<PatternRef<'_>> {
    let p = p.trim();
    if p.is_empty() {
        return None;
    }
    if p == "*" {
        return Some(PatternRef {
            wildcard_sub: false,
            any: true,
            host: "",
            port: None,
        });
    }
    let (host_part, port) = match p.rsplit_once(':') {
        // not an IPv6 literal
        Some((h, port))
            if !h.contains(':') && !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) =>
        {
            (h, port.parse::<u16>().ok())
        }
        _ => (p.trim_matches(|c| c == '[' || c == ']'), None),
    };
    if let Some(rest) = host_part.strip_prefix("*.") {
        if rest.is_empty() || rest.contains('*') {
            return None;
        }
        return Some(PatternRef {
            wildcard_sub: true,
            any: false,
            host: rest,
            port,
        });
    }
    if host_part.contains('*') {
        return None;
    }
    Some(PatternRef {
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

/// `localhost`, `*.localhost`, `*.local`, `*.internal` or an IP literal in a non-public range.
pub fn is_local_host(host: &str) -> bool {
    let h = host.trim_end_matches('.');
    if h.eq_ignore_ascii_case("localhost")
        || ends_with_ascii_ci(h, ".localhost")
        || ends_with_ascii_ci(h, ".local")
        || ends_with_ascii_ci(h, ".internal")
    {
        return true;
    }
    h.parse::<IpAddr>()
        .map(|ip| is_private_ip(&ip))
        .unwrap_or(false)
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Verdict {
    /// Host is public and matched; resolved addresses must not be private.
    Public,
    /// Listed by an exact entry (loopback/private addresses allowed, no resolver guard). `local` = the name itself is local.
    Explicit {
        local: bool,
    },
    Denied,
}

/// Decide whether `host:port` may be requested under the grant's `hosts`.
pub fn check_host(hosts: &[String], host: &str, port: Option<u16>) -> Verdict {
    let host = host
        .trim_matches(|c| c == '[' || c == ']')
        .trim_end_matches('.');
    if host.is_empty() {
        return Verdict::Denied;
    }
    let local = is_local_host(host);
    let mut wildcard_hit = false;
    for raw in hosts {
        let Some(p) = parse_pattern_ref(raw) else {
            continue;
        };
        if p.port.is_some() && p.port != port {
            continue;
        }
        if !p.any && !p.wildcard_sub {
            if p.host.eq_ignore_ascii_case(host) {
                return Verdict::Explicit { local };
            }
        } else if !local
            && !wildcard_hit
            && (p.any
                || (p.wildcard_sub
                    && host.len() > p.host.len() + 1
                    && ends_with_ascii_ci(host, p.host)
                    && host.as_bytes()[host.len() - p.host.len() - 1] == b'.'))
        {
            wildcard_hit = true;
        }
    }
    if local {
        return Verdict::Denied;
    }
    if wildcard_hit {
        Verdict::Public
    } else {
        Verdict::Denied
    }
}

// ------------------------------------------------------------------ agents

/// Refuses to connect to private addresses (DNS rebinding / wildcard-matched names that resolve inward).
#[derive(Debug, Default)]
pub(crate) struct GuardResolver(DefaultResolver);

impl Resolver for GuardResolver {
    fn resolve(
        &self,
        uri: &http::Uri,
        config: &ureq::config::Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, ureq::Error> {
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
fn agent_open() -> &'static ureq::Agent {
    static A: OnceLock<ureq::Agent> = OnceLock::new();
    A.get_or_init(|| base_config(true).build().into())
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

/// Scheme, host and effective port: credentials follow a redirect only within one origin, as in browsers and curl.
fn origin(t: &Target) -> (Option<&str>, &str, u16) {
    let scheme = t.uri.scheme_str();
    let default = if scheme == Some("https") { 443 } else { 80 };
    let port = t.uri.authority().and_then(|a| a.port_u16()).unwrap_or(default);
    (scheme, t.host.as_str(), port)
}

/// The grant's `publicOnly: true`: every listed host is treated as a public one. An exact entry then gets no pass to
/// loopback or private addresses, neither by name nor by what the name resolves to. Builder sets it on the apps it writes,
/// whose hosts come from generated code.
fn public_only(constraints: &Value) -> bool {
    constraints.get("publicOnly").and_then(Value::as_bool).unwrap_or(false)
}

/// The verdict under `publicOnly`: a local name is refused, and an explicit public name is held to public addresses.
pub(crate) fn narrow_public(v: Verdict) -> Verdict {
    match v {
        Verdict::Explicit { local: true } => Verdict::Denied,
        Verdict::Explicit { local: false } => Verdict::Public,
        other => other,
    }
}

fn parse_target(url: &str, hosts: &[String], public_only: bool) -> MiniResult<Target> {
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
    let verdict = if public_only { narrow_public(verdict) } else { verdict };
    if verdict == Verdict::Denied {
        let msg = if is_local_host(&host) {
            format!(
                "`{host}` is a local or private address; the app's grant must list it explicitly"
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
        Verdict::Explicit { local: true } => agent_local(),
        Verdict::Explicit { local: false } => agent_open(),
        _ => agent_guarded(),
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
    let public_only = public_only(&call.constraints);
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
    let mut target = parse_target(&url, &hosts, public_only)?;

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
                let next_t = parse_target(&next, &hosts, public_only).map_err(|e| {
                    MiniError::new(
                        e.code,
                        format!(
                            "redirected to a place this app may not contact: {}",
                            e.message
                        ),
                    )
                })?;
                if origin(&next_t) != origin(&target) {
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
