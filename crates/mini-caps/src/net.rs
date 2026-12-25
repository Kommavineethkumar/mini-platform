//! `net.fetch` — HTTP(S) requests to allow-listed hosts only.
//!
//! * `constraints.hosts`: `example.com` (exact), `*.example.com` (subdomains), `*` (any public host; only when listed).
//! * Loopback / private / link-local targets need an exact entry (`127.0.0.1`, `localhost`, `10.0.0.5:8080`);
//!   wildcards never match them, and a wildcard-matched name that *resolves* to such an address is refused.
//! * Redirects are followed here (max 5) so every hop is checked against the allow-list again.
//! * `constraints.askLocal: true`: an address on the person's own network that is not listed is asked about
//!   ([`HostEnv::allow_local_reach`]) instead of refused, for every hop. Cloud metadata addresses never are.
//! * `attach` puts a saved secret into the request ([`HostEnv::secret_for_request`]); [`Veil`] takes it out of everything
//!   the app gets back.
use crate::util::*;
use crate::veil::{percent, Veil, UNRESERVED};
use base64::Engine;
use mini_contract::*;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, ToSocketAddrs};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use ureq::http;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};

pub const MAX_BODY: usize = 10 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);
/// What `timeoutMs` may ask for.
const TIMEOUT_MS: std::ops::RangeInclusive<u64> = 1_000..=120_000;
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

/// An address on the person's own computer or network that they can be asked about: loopback, private, shared (CGNAT, as
/// Tailscale uses) and IPv6 unique local. Never a cloud's metadata address (link-local 169.254.0.0/16 and the few that
/// clouds put inside the private ranges), nor the unspecified, multicast and reserved ones: nobody runs a server there.
pub fn is_own_network_ip(ip: &IpAddr) -> bool {
    const ALIBABA_METADATA: Ipv4Addr = Ipv4Addr::new(100, 100, 100, 200);
    let v6 = match ip {
        IpAddr::V4(v4) => return own_v4(v4),
        IpAddr::V6(v6) => v6,
    };
    fn own_v4(v4: &Ipv4Addr) -> bool {
        let o = v4.octets();
        (v4.is_loopback() || v4.is_private() || (o[0] == 100 && (o[1] & 0xc0) == 64)) && *v4 != ALIBABA_METADATA
    }
    if let Some(v4) = v6.to_ipv4_mapped() {
        return own_v4(&v4);
    }
    let s = v6.segments();
    // fd00:ec2::/32 is AWS's (metadata at ::254, credentials at ::23), fd20:ce::/32 Google Cloud's.
    let cloud = (s[0] == 0xfd00 && s[1] == 0xec2) || (s[0] == 0xfd20 && s[1] == 0xce);
    v6.is_loopback() || ((s[0] & 0xfe00) == 0xfc00 && !cloud)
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

/// For an address the person said yes to: their own network is let through, a cloud's metadata address never is, whatever
/// the name resolves to by now. `own_only` also refuses public addresses, for a request that is safe on their own network
/// alone (a secret over plain http, a certificate nobody vouches for).
#[derive(Debug, Default)]
struct ReachResolver {
    inner: DefaultResolver,
    own_only: bool,
}

const NOT_OWN: &str = "not an own-network address";
const NEVER_REACHED: &str = "an address that is never reached";

impl Resolver for ReachResolver {
    fn resolve(
        &self,
        uri: &http::Uri,
        config: &ureq::config::Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, ureq::Error> {
        let addrs = self.inner.resolve(uri, config, timeout)?;
        let mut out = self.inner.empty();
        let mut public = false;
        for a in addrs.iter() {
            let is_public = !is_private_ip(&a.ip());
            public |= is_public;
            if is_own_network_ip(&a.ip()) || (is_public && !self.own_only) {
                out.push(*a);
            }
        }
        if out.is_empty() {
            let why = if public { NOT_OWN } else { NEVER_REACHED };
            return Err(ureq::Error::Io(std::io::Error::new(std::io::ErrorKind::PermissionDenied, why)));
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

/// Addresses the person said yes to, reached directly. Its connections are its own, so none is ever reused by a request
/// that did not get that yes.
fn agent_approved() -> &'static ureq::Agent {
    static A: OnceLock<ureq::Agent> = OnceLock::new();
    A.get_or_init(|| ureq::Agent::with_parts(base_config(false).build(), DefaultConnector::default(), ReachResolver::default()))
}
/// For addresses another server hands over while the person signs in to it: public ones only, or, for a server on the person's
/// own network, that network too. A cloud's metadata address is never reached, and no redirect is followed.
pub fn handed_over_agent(own_network: bool) -> ureq::Agent {
    if own_network { agent_approved().clone() } else { agent_guarded().clone() }
}

/// Whether a name leads to the person's own network by now, and nowhere else.
pub fn leads_home(host: &str, port: u16) -> bool {
    use std::net::ToSocketAddrs;
    let host = host.trim_matches(|c| c == '[' || c == ']');
    is_local_host(host) || (host, port).to_socket_addrs().is_ok_and(|a| { let mut a = a.peekable(); a.peek().is_some() && a.all(|a| is_own_network_ip(&a.ip())) })
}

/// The person's own network and nothing else. With `own_certificate` any certificate is taken; that agent keeps its
/// connections apart, so no other request ever travels over one whose certificate nobody checked.
fn agent_own(own_certificate: bool) -> &'static ureq::Agent {
    static CHECKED: OnceLock<ureq::Agent> = OnceLock::new();
    static ANY: OnceLock<ureq::Agent> = OnceLock::new();
    let resolver = || ReachResolver { inner: DefaultResolver::default(), own_only: true };
    if own_certificate {
        ANY.get_or_init(|| {
            let tls = ureq::tls::TlsConfig::builder().disable_verification(true).build();
            ureq::Agent::with_parts(base_config(false).tls_config(tls).build(), DefaultConnector::default(), resolver())
        })
    } else {
        CHECKED.get_or_init(|| ureq::Agent::with_parts(base_config(false).build(), DefaultConnector::default(), resolver()))
    }
}

/// Which connections a hop uses, worked out by [`Reach::route`] after every check and question.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Route {
    /// Public addresses only.
    Guarded,
    /// An exact public entry: wherever it resolves.
    Open,
    /// An exact local entry.
    Local,
    /// The person said yes to this address on their own network.
    Approved,
    /// Their own network only.
    Own { own_certificate: bool },
}

impl Route {
    fn agent(self) -> &'static ureq::Agent {
        match self {
            Route::Guarded => agent_guarded(),
            Route::Open => agent_open(),
            Route::Local => agent_local(),
            Route::Approved => agent_approved(),
            Route::Own { own_certificate } => agent_own(own_certificate),
        }
    }
}

// ------------------------------------------------------------------ request

#[derive(Clone)]
struct Target {
    uri: http::Uri,
    host: String,
    verdict: Verdict,
}

impl Target {
    /// The host as a person and a yes name it: lower case, no brackets, no trailing dot.
    fn plain_host(&self) -> String {
        self.host.trim_matches(|c| c == '[' || c == ']').trim_end_matches('.').to_ascii_lowercase()
    }
    fn is_https(&self) -> bool {
        self.uri.scheme_str() == Some("https")
    }
    fn port(&self) -> u16 {
        origin(self).2
    }
}

/// Scheme, host and effective port: credentials follow a redirect only within one origin, as in browsers and curl.
fn origin(t: &Target) -> (Option<&str>, &str, u16) {
    let scheme = t.uri.scheme_str();
    let default = if scheme == Some("https") { 443 } else { 80 };
    let port = t.uri.authority().and_then(|a| a.port_u16()).unwrap_or(default);
    (scheme, t.host.as_str(), port)
}

/// The origin an address goes to, as `onlyTo` compares it (`http://127.0.0.1:4010`), and the name a person reads for it: the host,
/// with its port unless it is https on the usual one. Read with the parser a request is sent with, so both name the server that is
/// really reached. `None` for an address `net.fetch` would not send to at all.
pub fn origin_of(url: &str) -> Option<(String, String)> {
    let t = parse_target(url, &["*".into()], false, true).ok()?;
    let host = t.plain_host();
    let host = if host.contains(':') { format!("[{host}]") } else { host };
    let scheme = t.uri.scheme_str()?;
    let port = t.port();
    let name = if scheme == "https" && port == 443 { host.clone() } else { format!("{host}:{port}") };
    (!host.is_empty()).then(|| (format!("{scheme}://{host}:{port}"), name))
}

/// `onlyTo`: the origins this request may reach, itself and every redirect. Absent: wherever the grant allows.
fn only_to(args: &Value) -> MiniResult<Option<Vec<String>>> {
    match args.get("onlyTo") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(list)) => list
            .iter()
            .map(|v| v.as_str().and_then(origin_of).map(|(origin, _)| origin).ok_or_else(|| MiniError::invalid("`onlyTo` must be a list of web addresses")))
            .collect::<MiniResult<Vec<_>>>()
            .map(Some),
        Some(_) => Err(MiniError::invalid("`onlyTo` must be a list of web addresses")),
    }
}

/// Refuse a hop to a server that is not in `onlyTo`, before anything is sent to it.
fn stay(only_to: Option<&[String]>, t: &Target) -> MiniResult<()> {
    let Some(list) = only_to else { return Ok(()) };
    let here = origin_of(&t.uri.to_string());
    match here {
        Some((origin, _)) if list.contains(&origin) => Ok(()),
        _ => Err(refused(format!("`{}` is not one of the servers this may go to, so nothing was sent there", t.host), "other_server")),
    }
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

/// `ask_local`: a local address the grant does not list comes back `Denied` for [`Reach::route`] to ask about, instead of
/// as an error.
fn parse_target(url: &str, hosts: &[String], public_only: bool, ask_local: bool) -> MiniResult<Target> {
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
    let local = is_local_host(host.trim_matches(|c| c == '[' || c == ']'));
    if verdict == Verdict::Denied && !(ask_local && local) {
        let msg = if local {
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

/// A hop that failed. `private`: the name resolved to a private address and nothing was sent.
struct SendErr {
    error: MiniError,
    private: bool,
}

impl From<MiniError> for SendErr {
    fn from(error: MiniError) -> Self {
        SendErr { error, private: false }
    }
}

fn send_once(
    route: Route,
    timeout: Option<Duration>,
    method: &str,
    t: &Target,
    headers: &[(String, String)],
    body: &[u8],
) -> Result<(Resp, Option<String>), SendErr> {
    let agent = route.agent();
    let failed = |e| map_ureq_err(e, &t.host, timeout.unwrap_or(TIMEOUT));
    let mut b = http::Request::builder().method(method).uri(t.uri.clone());
    for (k, v) in headers {
        b = b.header(k.as_str(), v.as_str());
    }
    fn run<B: ureq::AsSendBody>(agent: &ureq::Agent, timeout: Option<Duration>, r: http::Request<B>) -> Result<http::Response<ureq::Body>, ureq::Error> {
        match timeout {
            Some(t) => agent.run(agent.configure_request(r).timeout_global(Some(t)).build()),
            None => agent.run(r),
        }
    }
    let bad = |e: http::Error| MiniError::invalid(format!("bad request: {e}"));
    let res = if body.is_empty() && matches!(method, "GET" | "HEAD" | "DELETE" | "OPTIONS") {
        run(agent, timeout, b.body(()).map_err(bad)?)
    } else {
        run(agent, timeout, b.body(body.to_vec()).map_err(bad)?)
    };
    let mut resp = res.map_err(failed)?;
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
                )
                .into(),
                other => failed(other),
            })?
    };
    if data.len() > MAX_BODY {
        return Err(MiniError::new(
            ErrorCode::UpstreamError,
            "the response is larger than 10 MB",
        )
        .into());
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

fn refused(message: impl Into<String>, reason: &str) -> MiniError {
    MiniError::forbidden(message).with_detail(json!({ "reason": reason }))
}
fn never_reached(host: &str) -> MiniError {
    refused(format!("`{host}` is an address Mini never connects apps to"), "blocked_address")
}

fn map_ureq_err(e: ureq::Error, host: &str, timeout: Duration) -> SendErr {
    let s = e.to_string();
    if s.contains("private network address blocked") {
        return SendErr { error: MiniError::forbidden(format!("`{host}` resolves to a private network address")), private: true };
    }
    if s.contains(NOT_OWN) {
        return refused(format!("`{host}` is not on your own network"), "not_own_network").into();
    }
    if s.contains(NEVER_REACHED) {
        return never_reached(host).into();
    }
    match e {
        ureq::Error::Timeout(_) => MiniError::new(
            ErrorCode::Timeout,
            format!("`{host}` did not answer within {} seconds", seconds(timeout)),
        ),
        other => {
            let certificate = matches!(other, ureq::Error::Rustls(_)) || s.contains("certificate");
            let e = MiniError::new(
                ErrorCode::UpstreamError,
                format!("could not reach `{host}`: {other}"),
            );
            // So an app can offer `ownCertificate` for a server on the person's own network.
            if certificate { e.with_detail(json!({ "reason": "certificate" })) } else { e }
        }
    }
    .into()
}

/// `30`, or `1.5` when it is not a whole number.
fn seconds(d: Duration) -> String {
    let s = format!("{:.1}", d.as_secs_f64());
    s.strip_suffix(".0").map(String::from).unwrap_or(s)
}

/// Resolve a `Location` header against the URL it came from.
pub(crate) fn join_location(base: &http::Uri, loc: &str) -> Option<String> {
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

/// The caller's options, checked before anything is asked or sent.
struct Plan {
    hosts: Vec<String>,
    public_only: bool,
    ask_local: bool,
    own_certificate: bool,
    follow: bool,
    timeout: Option<Duration>,
    attach: Option<Attach>,
    only_to: Option<Vec<String>>,
}

struct Attach {
    item_id: String,
    how: AttachAs,
    /// The header or the query parameter; empty for the other two.
    name: String,
}

/// Headers the connection sets itself; an app's own are ignored.
fn reserved_header(name: &str) -> bool {
    matches!(name.to_ascii_lowercase().as_str(), "host" | "content-length" | "transfer-encoding" | "connection" | "upgrade")
}

fn flag(args: &Value, key: &str, default: bool) -> MiniResult<bool> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(default),
        Some(v) => v.as_bool().ok_or_else(|| MiniError::invalid(format!("`{key}` must be true or false"))),
    }
}

impl Plan {
    fn of(args: &Value, constraints: &Value, actor: &Actor) -> MiniResult<Plan> {
        let public_only = public_only(constraints);
        let timeout = match opt_u64(args, "timeoutMs")? {
            None => None,
            Some(ms) if TIMEOUT_MS.contains(&ms) => Some(Duration::from_millis(ms)),
            Some(_) => return Err(MiniError::invalid("`timeoutMs` must be between 1000 and 120000")),
        };
        let plan = Plan {
            hosts: hosts_of(constraints),
            public_only,
            // An agent never reaches further than the list the person read at install.
            ask_local: !public_only && !actor.is_agentic() && constraints.get("askLocal").and_then(Value::as_bool) == Some(true),
            own_certificate: flag(args, "ownCertificate", false)?,
            follow: flag(args, "followRedirects", true)?,
            timeout,
            attach: Attach::of(args)?,
            only_to: only_to(args)?,
        };
        if actor.is_agentic() && plan.attach.is_some() {
            return Err(refused("agents cannot send your saved keys", "agent"));
        }
        if actor.is_agentic() && plan.own_certificate {
            return Err(refused("agents cannot accept a server's own certificate", "agent"));
        }
        Ok(plan)
    }
}

impl Attach {
    fn of(args: &Value) -> MiniResult<Option<Attach>> {
        let a = match args.get("attach") {
            None | Some(Value::Null) => return Ok(None),
            Some(v) if v.is_object() => v,
            Some(_) => return Err(MiniError::invalid("`attach` must be an object")),
        };
        let item_id = arg_str(a, "itemId").map_err(|_| MiniError::invalid("`attach.itemId` is required"))?.to_string();
        let how = match opt_str(a, "as") {
            Some("bearer") => AttachAs::Bearer,
            Some("basic") => AttachAs::Basic,
            Some("header") => AttachAs::Header,
            Some("query") => AttachAs::Query,
            _ => return Err(MiniError::invalid("`attach.as` must be bearer, basic, header or query")),
        };
        let name = opt_str(a, "name").unwrap_or("").trim().to_string();
        match how {
            AttachAs::Header if http::HeaderName::from_bytes(name.as_bytes()).is_err() || reserved_header(&name) || name.eq_ignore_ascii_case("accept-encoding") => {
                return Err(MiniError::invalid("`attach.name` must be a header an app may set"));
            }
            AttachAs::Query if name.is_empty() => return Err(MiniError::invalid("`attach.name` must name a query parameter")),
            _ => {}
        }
        Ok(Some(Attach { item_id, how, name }))
    }

    /// The header this secret travels in, if it does.
    fn header(&self) -> Option<&str> {
        match self.how {
            AttachAs::Bearer | AttachAs::Basic => Some("authorization"),
            AttachAs::Header => Some(&self.name),
            AttachAs::Query => None,
        }
    }

    /// Put the secret into the request, in place of anything the app put there itself.
    fn put(&self, lent: &LentSecret, headers: &mut Vec<(String, String)>, t: &mut Target) -> MiniResult<()> {
        let value = match self.how {
            AttachAs::Bearer => format!("Bearer {}", lent.secret.trim()),
            AttachAs::Basic => {
                let pair = zeroize::Zeroizing::new(format!("{}:{}", lent.username.as_deref().unwrap_or(""), lent.secret));
                format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(pair.as_bytes()))
            }
            AttachAs::Header => lent.secret.trim().to_string(),
            AttachAs::Query => {
                let mut query = without_param(t.uri.query().unwrap_or(""), &self.name);
                if !query.is_empty() {
                    query.push('&');
                }
                query.push_str(&format!("{}={}", percent(&self.name, UNRESERVED, true), percent(lent.secret.trim(), UNRESERVED, true)));
                t.uri = with_query(&t.uri, &query).ok_or_else(|| MiniError::invalid("the saved key does not fit into this address"))?;
                return Ok(());
            }
        };
        let name = self.header().unwrap_or_default();
        if http::HeaderValue::from_str(&value).is_err() {
            return Err(MiniError::invalid("that saved item has characters a header cannot carry"));
        }
        headers.retain(|(k, _)| !k.eq_ignore_ascii_case(name));
        headers.push((name.to_string(), value));
        Ok(())
    }

    /// Before a redirect to another origin: the header goes, and the query parameter if the address still has it.
    fn drop_from(&self, headers: &mut Vec<(String, String)>, t: &mut Target) {
        if let Some(name) = self.header() {
            headers.retain(|(k, _)| !k.eq_ignore_ascii_case(name));
        } else if let Some(query) = t.uri.query() {
            if let Some(uri) = with_query(&t.uri, &without_param(query, &self.name)) {
                t.uri = uri;
            }
        }
    }
}

/// A query without the parameters called `name`; the rest stays as written.
fn without_param(query: &str, name: &str) -> String {
    let decoded = |s: &str| {
        let bytes = s.as_bytes();
        let mut out = Vec::with_capacity(bytes.len());
        let mut i = 0;
        while i < bytes.len() {
            let hex = (bytes[i] == b'%').then(|| s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
            out.push(hex.unwrap_or(if bytes[i] == b'+' { b' ' } else { bytes[i] }));
            i += if hex.is_some() { 3 } else { 1 };
        }
        out
    };
    let keep = |pair: &&str| !pair.is_empty() && decoded(pair.split('=').next().unwrap_or("")) != name.as_bytes();
    query.split('&').filter(keep).collect::<Vec<_>>().join("&")
}

fn with_query(uri: &http::Uri, query: &str) -> Option<http::Uri> {
    let path = uri.path();
    let mut parts = uri.clone().into_parts();
    let whole = if query.is_empty() { path.to_string() } else { format!("{path}?{query}") };
    parts.path_and_query = Some(whole.parse().ok()?);
    http::Uri::from_parts(parts).ok()
}

/// What a name resolves to, for a decision that has to be made before anything is sent. The connection checks again.
#[derive(Debug, PartialEq, Eq)]
enum Resolves {
    /// At least one public address.
    Public,
    /// Only addresses on the person's own network (or ones that are never reached).
    Own,
    /// Nothing that may be reached.
    Never,
}

fn sort_addresses(ips: &[IpAddr]) -> Resolves {
    if ips.iter().any(|ip| !is_private_ip(ip)) {
        Resolves::Public
    } else if ips.iter().any(is_own_network_ip) {
        Resolves::Own
    } else {
        Resolves::Never
    }
}

/// Decides how each hop is reached, asking the person where the grant says to (`askLocal`).
struct Reach {
    env: Arc<dyn HostEnv>,
    actor: Actor,
    app_id: String,
    context: Context,
    ask_local: bool,
    own_certificate: bool,
    /// Said yes to during this call: "Allow once" covers the whole call, so a redirect back does not ask again.
    allowed: HashSet<(String, u16)>,
}

impl Reach {
    async fn resolve(&self, t: &Target) -> MiniResult<Resolves> {
        let (host, port) = (t.plain_host(), t.port());
        let name = host.clone();
        let found = blocking(move || Ok((name.as_str(), port).to_socket_addrs().map(|a| a.map(|a| a.ip()).collect::<Vec<_>>()))).await?;
        match found {
            Ok(ips) if !ips.is_empty() => Ok(sort_addresses(&ips)),
            _ => Err(MiniError::new(ErrorCode::UpstreamError, format!("could not reach `{host}`: no such address"))),
        }
    }

    async fn ask(&mut self, t: &Target) -> MiniResult<()> {
        let at = (t.plain_host(), t.port());
        if !self.allowed.contains(&at) {
            let ask = LocalReach { actor: self.actor.clone(), app_id: self.app_id.clone(), context: self.context.clone(), host: at.0.clone(), port: at.1 };
            self.env.allow_local_reach(ask).await?;
            self.allowed.insert(at);
        }
        Ok(())
    }

    /// A public name whose guarded request found only private addresses: with `askLocal` the person is asked, naming it.
    async fn after_private(&mut self, t: &Target, refusal: MiniError) -> MiniResult<Route> {
        if !self.ask_local {
            return Err(refusal);
        }
        match self.resolve(t).await? {
            Resolves::Never => Err(never_reached(&t.host)),
            _ => {
                self.ask(t).await?;
                Ok(Route::Approved)
            }
        }
    }

    /// `with_secret`: this hop carries the attached secret.
    async fn route(&mut self, t: &Target, with_secret: bool) -> MiniResult<Route> {
        // Safe on the person's own network and nowhere else.
        let bare = with_secret && !t.is_https();
        let own_only = self.own_certificate || bare;
        let own = Route::Own { own_certificate: self.own_certificate };
        let not_own = || {
            if bare {
                refused(format!("a saved key is only sent to `{}` over https, because anyone on the way could read it", t.host), "insecure_send")
            } else {
                refused(format!("a server's own certificate is only accepted on your own network, and `{}` is not on it", t.host), "own_certificate_public")
            }
        };
        match t.verdict {
            Verdict::Explicit { local: true } => Ok(if own_only { own } else { Route::Local }),
            Verdict::Explicit { local: false } if !own_only => Ok(Route::Open),
            Verdict::Explicit { local: false } => match self.resolve(t).await? {
                Resolves::Own => Ok(own),
                Resolves::Public => Err(not_own()),
                Resolves::Never => Err(never_reached(&t.host)),
            },
            Verdict::Public if own_only && !self.ask_local => Err(not_own()),
            // Looked up here and not left to the guarded connection: behind a proxy that one never sees the name's address,
            // and with a secret the person is asked about the address first.
            Verdict::Public if self.ask_local => match self.resolve(t).await {
                Ok(Resolves::Own) => {
                    self.ask(t).await?;
                    Ok(if own_only { own } else { Route::Approved })
                }
                Ok(Resolves::Never) => Err(never_reached(&t.host)),
                Ok(Resolves::Public) if own_only => Err(not_own()),
                Err(e) if own_only => Err(e),
                // The guarded request says what is wrong with the name, or reaches it through a proxy.
                Ok(Resolves::Public) | Err(_) => Ok(Route::Guarded),
            },
            Verdict::Public => Ok(Route::Guarded),
            // A local address the grant does not list; `parse_target` lets it through only with `askLocal`.
            Verdict::Denied => {
                let found = self.resolve(t).await?;
                if found == Resolves::Never {
                    return Err(never_reached(&t.host));
                }
                if own_only && found == Resolves::Public {
                    return Err(not_own());
                }
                self.ask(t).await?;
                Ok(if own_only { own } else { Route::Approved })
            }
        }
    }
}

async fn request(call: CapCall) -> MiniResult<Value> {
    // Filled once a secret is lent; everything that goes back to the app passes through it.
    let mut veil = Veil::default();
    match run(call, &mut veil).await {
        Ok(v) => Ok(v),
        Err(e) => Err(MiniError { message: veil.text(&e.message), ..e }),
    }
}

async fn run(call: CapCall, veil: &mut Veil) -> MiniResult<Value> {
    let args = &call.args;
    let plan = Plan::of(args, &call.constraints, &call.actor)?;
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
    let mut target = parse_target(&url, &plan.hosts, plan.public_only, plan.ask_local)?;
    stay(plan.only_to.as_deref(), &target)?;

    let mut headers: Vec<(String, String)> = Vec::new();
    match args.get("headers") {
        None | Some(Value::Null) => {}
        Some(Value::Object(m)) => {
            for (k, v) in m {
                let v = v
                    .as_str()
                    .ok_or_else(|| MiniError::invalid("header values must be strings"))?;
                if reserved_header(k) {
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
    let body: Vec<u8> = match (opt_str(args, "body"), opt_str(args, "bodyBase64")) {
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
    let mut body = Arc::new(body);

    let app_id = app_id_of(&call);
    let mut reach = Reach {
        env: call.env.clone(),
        actor: call.actor.clone(),
        app_id: app_id.clone(),
        context: call.context.clone(),
        ask_local: plan.ask_local,
        own_certificate: plan.own_certificate,
        allowed: HashSet::new(),
    };
    // Still in the request: gone after the first redirect to another origin.
    let mut attached = plan.attach.as_ref();
    let mut route = reach.route(&target, attached.is_some()).await?;
    if let Some(a) = attached {
        let lent = call
            .env
            .secret_for_request(SecretSend {
                actor: call.actor.clone(),
                app_id,
                context: call.context.clone(),
                item_id: a.item_id.clone(),
                how: a.how,
                scheme: target.uri.scheme_str().unwrap_or_default().to_string(),
                host: target.plain_host(),
                port: target.port(),
            })
            .await?;
        if lent.secret.trim().is_empty() {
            return Err(MiniError::invalid("that saved item is empty"));
        }
        let pair = zeroize::Zeroizing::new(format!("{}:{}", lent.username.as_deref().unwrap_or(""), lent.secret));
        *veil = Veil::over(&[&lent.secret, &pair]);
        a.put(&lent, &mut headers, &mut target)?;
        // An answer packed in a way Mini cannot open could not be checked for the secret.
        headers.retain(|(k, _)| !k.eq_ignore_ascii_case("accept-encoding"));
        headers.push(("accept-encoding".into(), "identity".into()));
    }

    let mut redirects: Vec<(u16, String)> = Vec::new();
    // Time on the network only: the person's time to answer a question is not the server's.
    let mut elapsed = Duration::ZERO;
    let (resp, final_url) = loop {
        let timeout = match plan.timeout {
            Some(t) if elapsed >= t => {
                return Err(MiniError::new(ErrorCode::Timeout, format!("`{}` did not answer within {} seconds", target.host, seconds(t))));
            }
            Some(t) => Some(t - elapsed),
            None => None,
        };
        let sent = {
            let (method, target, headers, body) = (method.clone(), target.clone(), headers.clone(), body.clone());
            blocking(move || {
                let started = Instant::now();
                let r = send_once(route, timeout, &method, &target, &headers, &body);
                Ok((r, started.elapsed()))
            })
            .await?
        };
        elapsed += sent.1;
        let (resp, location) = match sent.0 {
            Ok(ok) => ok,
            Err(SendErr { error, private: true }) => {
                route = reach.after_private(&target, error).await?;
                continue;
            }
            // The whole time allowed, not what was left of it for this hop.
            Err(SendErr { error, .. }) if error.code == ErrorCode::Timeout => {
                return Err(MiniError { message: format!("`{}` did not answer within {} seconds", target.host, seconds(plan.timeout.unwrap_or(TIMEOUT))), ..error });
            }
            Err(SendErr { error, .. }) => return Err(error),
        };
        let redirect = matches!(resp.status, 301 | 302 | 303 | 307 | 308);
        match (redirect, location) {
            (true, Some(loc)) if plan.follow && redirects.len() < MAX_REDIRECTS => {
                let next = join_location(&target.uri, &loc)
                    .ok_or_else(|| MiniError::new(ErrorCode::UpstreamError, "bad redirect"))?;
                let elsewhere = |e: MiniError| MiniError {
                    message: format!(
                        "redirected to a place this app may not contact: {}",
                        e.message
                    ),
                    ..e
                };
                let mut next_t = parse_target(&next, &plan.hosts, plan.public_only, plan.ask_local).map_err(elsewhere)?;
                stay(plan.only_to.as_deref(), &next_t)?;
                if origin(&next_t) != origin(&target) {
                    headers.retain(|(k, _)| {
                        !matches!(
                            k.to_ascii_lowercase().as_str(),
                            "authorization" | "cookie" | "proxy-authorization"
                        )
                    });
                    if let Some(a) = attached.take() {
                        a.drop_from(&mut headers, &mut next_t);
                    }
                    // The server wrote the secret into the address it sends the request on to.
                    if veil.found_in(&next_t.uri.to_string()) {
                        return Err(refused(format!("`{}` tried to pass your saved key on to `{}`, so Mini stopped", target.host, next_t.host), "secret_in_redirect"));
                    }
                }
                if resp.status == 303 || (matches!(resp.status, 301 | 302) && method == "POST") {
                    method = if method == "HEAD" {
                        "HEAD".into()
                    } else {
                        "GET".into()
                    };
                    body = Arc::new(Vec::new());
                }
                route = reach.route(&next_t, attached.is_some()).await.map_err(|e| if e.code == ErrorCode::Forbidden { elsewhere(e) } else { e })?;
                redirects.push((resp.status, next_t.uri.to_string()));
                target = next_t;
            }
            _ => break (resp, target.uri.to_string()),
        }
    };

    if plan.attach.is_some() && !resp.body.is_empty() {
        let packed = resp.headers.iter().filter(|(k, _)| k == "content-encoding").map(|(_, v)| v.as_str()).collect::<Vec<_>>().join(",");
        // ureq opens `gzip`; anything else arrives as it was sent.
        if !matches!(packed.as_str(), "" | "identity" | "gzip") {
            return Err(MiniError::new(ErrorCode::UpstreamError, "the answer is packed in a way Mini cannot check for your saved key, so it was not passed on")
                .with_detail(json!({ "reason": "packed_answer" })));
        }
    }
    let size = resp.body.len();
    let mut hmap = Map::new();
    for (k, v) in resp.headers {
        let (k, v) = (veil.header_name(&k), veil.text(&v));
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
    let redirects: Vec<Value> = redirects.iter().map(|(status, url)| json!({ "status": status, "url": veil.text(url) })).collect();
    let mut out = json!({
        "status": resp.status, "headers": hmap, "url": veil.text(&final_url),
        "elapsedMs": u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX), "size": size, "redirects": redirects,
    });
    match String::from_utf8(veil.bytes(resp.body)) {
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
            json(request(call).await?)
        })
    }
}
