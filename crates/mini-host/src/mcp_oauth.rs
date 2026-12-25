//! The rules for signing in to an MCP server through its web page: what is asked where, and what an answer must be before it is
//! believed (<https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization>). Pure: `mcp_sign_in.rs` does the asking.
use base64::Engine;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use reqwest::Url;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;

const MAX_SCOPES: usize = 60;
/// Asks for a sign-in that lasts, where the service offers one.
pub const STAY: &str = "offline_access";

pub fn refused(reason: &str, message: impl Into<String>) -> MiniError {
    MiniError::new(ErrorCode::UpstreamError, message).with_detail(json!({ "reason": reason }))
}

/// What a server said when it turned a request away.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Challenge {
    pub bearer: bool,
    pub metadata: Option<String>,
    pub scopes: Vec<String>,
    pub error: Option<String>,
}

/// Read `WWW-Authenticate`, which may hold several challenges. Only `Bearer` is Mini's.
pub fn challenge(header: &str) -> Challenge {
    let mut out = Challenge::default();
    let mut ours = false;
    for part in split_outside_quotes(header) {
        let part = part.trim();
        // `Bearer realm="x"`: a scheme stands before the first of its values, with a space and no `=` before it.
        let (scheme, rest) = match part.split_once(char::is_whitespace) {
            Some((s, r)) if !s.contains('=') => (Some(s), r.trim()),
            None if !part.contains('=') && !part.is_empty() => (Some(part), ""),
            _ => (None, part),
        };
        if let Some(s) = scheme {
            ours = s.eq_ignore_ascii_case("bearer");
            out.bearer |= ours;
        }
        let Some((k, v)) = rest.split_once('=').filter(|_| ours) else { continue };
        let v = unquote(v.trim());
        match k.trim().to_ascii_lowercase().as_str() {
            "resource_metadata" => out.metadata = Some(v),
            "scope" => out.scopes = scopes(&v),
            "error" => out.error = Some(v),
            _ => {}
        }
    }
    out
}

fn split_outside_quotes(s: &str) -> Vec<String> {
    let (mut out, mut now, mut quoted, mut escaped) = (Vec::new(), String::new(), false, false);
    for c in s.chars() {
        match c {
            _ if escaped => escaped = false,
            '\\' if quoted => escaped = true,
            '"' => quoted = !quoted,
            ',' if !quoted => {
                out.push(std::mem::take(&mut now));
                continue;
            }
            _ => {}
        }
        now.push(c);
    }
    out.push(now);
    out
}

fn unquote(v: &str) -> String {
    let Some(inner) = v.strip_prefix('"').and_then(|v| v.strip_suffix('"')) else { return v.to_string() };
    let (mut out, mut escaped) = (String::new(), false);
    for c in inner.chars() {
        if c == '\\' && !escaped {
            escaped = true;
        } else {
            escaped = false;
            out.push(c);
        }
    }
    out
}

/// The names in a `scope` value, each once, in their order. Anything that is no scope by the rules of OAuth is left out.
pub fn scopes(v: &str) -> Vec<String> {
    named(v.split(' ').map(String::from))
}

fn named(all: impl Iterator<Item = String>) -> Vec<String> {
    let mut seen = BTreeSet::new();
    all.filter(|s| !s.is_empty() && s.len() <= 200 && s.bytes().all(|b| matches!(b, 0x21 | 0x23..=0x5b | 0x5d..=0x7e)))
        .filter(|s| seen.insert(s.clone()))
        .take(MAX_SCOPES)
        .collect()
}

fn list(v: &Value) -> Vec<String> {
    named(v.as_array().into_iter().flatten().filter_map(|s| s.as_str().map(String::from)))
}

/// Everything in `a`, then what `b` adds.
pub fn both(a: &[String], b: &[String]) -> Vec<String> {
    named(a.iter().chain(b).cloned())
}

/// An address that may be asked, or opened for the person: https, or plain http on this computer for a server that is itself on
/// this computer. `own`: the server is on the person's own network, so its sign-in may be too.
pub fn usable(address: &str, own: bool, own_computer: bool) -> MiniResult<Url> {
    let bad = |why: &str| refused("sign_in_address", format!("It names a sign-in address that {why}, so Mini went no further."));
    if address.len() > 2000 || address.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(bad("cannot be read"));
    }
    let u = Url::parse(address).map_err(|_| bad("cannot be read"))?;
    let host = u.host_str().unwrap_or_default().trim_matches(|c| c == '[' || c == ']').to_string();
    if host.is_empty() || !u.username().is_empty() || u.password().is_some() || u.fragment().is_some() {
        return Err(bad("cannot be read"));
    }
    let here = own_computer && is_this_computer(&host);
    if u.scheme() != "https" && !(u.scheme() == "http" && here) {
        return Err(bad("is not encrypted"));
    }
    if !own && mini_caps::net::is_local_host(&host) {
        return Err(bad("is on your own network"));
    }
    Ok(u)
}

pub fn is_this_computer(host: &str) -> bool {
    let h = host.trim_matches(|c| c == '[' || c == ']');
    h.eq_ignore_ascii_case("localhost") || h.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

fn with_path(u: &Url, path: &str) -> String {
    let mut u = u.clone();
    u.set_query(None);
    u.set_fragment(None);
    u.set_path(path);
    u.to_string()
}

/// Where a server that does not say so itself keeps the page about its sign-in: for its own path, then for the whole host.
pub fn resource_pages(server: &Url) -> Vec<String> {
    let path = server.path().trim_end_matches('/');
    let mut out = vec![];
    if !path.is_empty() {
        out.push(with_path(server, &format!("/.well-known/oauth-protected-resource{path}")));
    }
    out.push(with_path(server, "/.well-known/oauth-protected-resource"));
    out
}

/// Where a sign-in service describes itself, in the order the standard gives.
pub fn service_pages(issuer: &Url) -> Vec<String> {
    let path = issuer.path().trim_end_matches('/');
    if path.is_empty() {
        return vec![with_path(issuer, "/.well-known/oauth-authorization-server"), with_path(issuer, "/.well-known/openid-configuration")];
    }
    vec![
        with_path(issuer, &format!("/.well-known/oauth-authorization-server{path}")),
        with_path(issuer, &format!("/.well-known/openid-configuration{path}")),
        with_path(issuer, &format!("{path}/.well-known/openid-configuration")),
    ]
}

/// The address a token is asked for, as the standard writes it: no query, no fragment, no lone slash at the end.
pub fn resource_of(server: &Url) -> String {
    let mut u = server.clone();
    u.set_query(None);
    u.set_fragment(None);
    let s = u.to_string();
    if u.path() == "/" { s.trim_end_matches('/').to_string() } else { s }
}

/// What a server says about its sign-in (RFC 9728).
#[derive(Debug, Clone, PartialEq)]
pub struct Resource {
    pub resource: String,
    pub service: String,
    pub scopes: Vec<String>,
}

pub fn resource(doc: &Value, server: &Url) -> MiniResult<Resource> {
    let named = doc["resource"].as_str().unwrap_or_default();
    let mine = Url::parse(named).ok().filter(|r| {
        // It may stand for the whole host or for a part of it that holds this server, never for another one.
        let (inner, outer) = (server.path().trim_end_matches('/'), r.path().trim_end_matches('/'));
        r.origin() == server.origin() && (inner == outer || inner.starts_with(&format!("{outer}/")))
    });
    if mine.is_none() {
        return Err(refused("sign_in_other", "Its sign-in is made out to another service, so Mini went no further."));
    }
    let service = doc["authorization_servers"].as_array().into_iter().flatten().find_map(Value::as_str).ok_or_else(|| refused("sign_in_unknown", "It does not say where to sign in."))?;
    Ok(Resource { resource: named.to_string(), service: service.to_string(), scopes: list(&doc["scopes_supported"]) })
}

/// A sign-in service, from its own description (RFC 8414 or OpenID Connect Discovery).
#[derive(Debug, Clone, PartialEq)]
pub struct Service {
    pub issuer: String,
    pub page: String,
    pub token: String,
    pub revoke: Option<String>,
    pub register: Option<String>,
    pub scopes: Vec<String>,
    pub auth: Vec<String>,
    /// It names itself in every answer, so an answer that does not is not its own.
    pub names_itself: bool,
    /// It takes the address of a page about Mini in place of a registration.
    pub reads_document: bool,
}

pub fn service(doc: &Value, issuer: &str, ok: &dyn Fn(&str) -> MiniResult<Url>) -> MiniResult<Service> {
    let text = |k: &str| doc[k].as_str().map(String::from);
    // Letter for letter: a page that describes another service is not to be used. Only the slash after a bare host may differ, as
    // both name the same place and services write it either way.
    let bare = |a: &str| if a.matches('/').count() == 3 { a.trim_end_matches('/').to_string() } else { a.to_string() };
    let Some(issuer) = doc["issuer"].as_str().filter(|i| bare(i) == bare(issuer)) else {
        return Err(refused("sign_in_other", "Its sign-in page describes another service, so Mini went no further."));
    };
    if !doc["code_challenge_methods_supported"].as_array().is_some_and(|m| m.iter().any(|m| m == "S256")) {
        return Err(refused("sign_in_weak", "Its sign-in lacks a protection Mini needs (PKCE), so Mini went no further."));
    }
    let need = |k: &str| -> MiniResult<String> {
        let a = text(k).ok_or_else(|| refused("sign_in_unknown", "Its sign-in service leaves out an address Mini needs."))?;
        ok(&a)?;
        Ok(a)
    };
    let maybe = |k: &str| text(k).filter(|a| ok(a).is_ok());
    Ok(Service {
        issuer: issuer.to_string(),
        page: need("authorization_endpoint")?,
        token: need("token_endpoint")?,
        revoke: maybe("revocation_endpoint"),
        register: maybe("registration_endpoint"),
        scopes: list(&doc["scopes_supported"]),
        auth: doc["token_endpoint_auth_methods_supported"].as_array().into_iter().flatten().filter_map(|m| m.as_str().map(String::from)).collect(),
        names_itself: doc["authorization_response_iss_parameter_supported"] == true,
        reads_document: doc["client_id_metadata_document_supported"] == true,
    })
}

/// The access to ask for: what the server named when it turned Mini away, else all it lists, with what the person gave before.
pub fn ask_for(challenged: &[String], listed: &[String], before: &[String], service: &Service) -> Vec<String> {
    let base = if challenged.is_empty() { listed } else { challenged };
    let mut out = both(before, base);
    if !out.is_empty() && service.scopes.iter().any(|s| s == STAY) {
        out = both(&out, &[STAY.to_string()]);
    }
    out
}

pub fn random() -> String {
    let b: [u8; 32] = rand::random();
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

pub fn proof(verifier: &str) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// The page the person signs in on.
#[allow(clippy::too_many_arguments)]
pub fn sign_in_page(service: &Service, client: &str, back: &str, scopes: &[String], resource: &str, state: &str, verifier: &str) -> MiniResult<String> {
    let mut u = Url::parse(&service.page).map_err(|_| refused("sign_in_address", "Its sign-in address cannot be read."))?;
    {
        let mut q = u.query_pairs_mut();
        q.append_pair("response_type", "code").append_pair("client_id", client).append_pair("redirect_uri", back);
        q.append_pair("code_challenge", &proof(verifier)).append_pair("code_challenge_method", "S256");
        q.append_pair("state", state).append_pair("resource", resource);
        if !scopes.is_empty() {
            q.append_pair("scope", &scopes.join(" "));
        }
        if scopes.iter().any(|s| s == STAY) {
            q.append_pair("prompt", "consent"); // OpenID Connect gives a lasting sign-in only with it
        }
    }
    Ok(u.to_string())
}

/// What came back to Mini's own address after the person signed in.
#[derive(Debug, PartialEq)]
pub enum Back {
    Code(String),
    /// Not an answer to this sign-in: leave it, and keep waiting.
    NotMine,
    Failed(&'static str, String),
}

pub fn back(query: &str, state: &str, service: &Service) -> Back {
    let all: Vec<(String, String)> = Url::parse(&format!("http://x/?{query}")).map(|u| u.query_pairs().into_owned().collect()).unwrap_or_default();
    let one = |k: &str| {
        let mut m = all.iter().filter(|(n, _)| n == k).map(|(_, v)| v.as_str());
        (m.next(), m.next().is_some())
    };
    let (Some(said), false) = one("state") else { return Back::NotMine };
    if Sha256::digest(said.as_bytes()) != Sha256::digest(state.as_bytes()) {
        return Back::NotMine;
    }
    // Before anything in the answer is believed or shown, its sender is checked (RFC 9207).
    let from = one("iss");
    if from.1 || from.0.is_some_and(|i| i != service.issuer) || (from.0.is_none() && service.names_itself) {
        return Back::Failed("sign_in_other", "The answer did not come from the service you signed in to, so Mini did not use it.".into());
    }
    match (one("error").0, one("code")) {
        (Some("access_denied"), _) => Back::Failed("sign_in_denied", "You said no on its page, so nothing was connected.".into()),
        (Some("invalid_scope"), _) => Back::Failed("sign_in_scope", "It does not give the access that was asked for.".into()),
        (Some(_), _) => Back::Failed("sign_in_failed", "Its page ended with an error. Try again.".into()),
        (None, (Some(c), false)) if !c.is_empty() && c.len() <= 8000 => Back::Code(c.to_string()),
        _ => Back::Failed("sign_in_failed", "Its page sent nothing Mini can use. Try again.".into()),
    }
}

/// The keys a sign-in ends with.
#[derive(Debug, Clone, PartialEq)]
pub struct Keys {
    pub access: String,
    pub refresh: Option<String>,
    pub expires_in: Option<u64>,
    pub scopes: Option<Vec<String>>,
}

pub fn keys(v: &Value) -> MiniResult<Keys> {
    let bad = || refused("sign_in_failed", "Its sign-in service gave Mini nothing it can use.");
    let key = |k: &str| v[k].as_str().filter(|s| s.len() >= 4 && s.len() <= 12_000 && s.bytes().all(|b| (0x21..=0x7e).contains(&b))).map(String::from);
    if !v["token_type"].as_str().is_some_and(|t| t.eq_ignore_ascii_case("bearer")) {
        return Err(bad());
    }
    let lasts = v["expires_in"].as_u64().or_else(|| v["expires_in"].as_str().and_then(|s| s.parse().ok()));
    Ok(Keys { access: key("access_token").ok_or_else(bad)?, refresh: key("refresh_token"), expires_in: lasts.map(|s| s.min(31_536_000)), scopes: v["scope"].as_str().map(scopes) })
}

pub fn form(pairs: &[(&str, &str)]) -> String {
    let mut u = Url::parse("http://x/").expect("a fixed address");
    u.query_pairs_mut().extend_pairs(pairs);
    u.query().unwrap_or_default().to_string()
}

/// How Mini says who it is to a sign-in service.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Client {
    pub id: String,
    pub secret: Option<String>,
    /// `client_secret_basic` puts the secret in a header; otherwise it goes in the form.
    pub basic: bool,
}

impl Client {
    /// The pairs and the header that go with a request to the service.
    pub fn sign<'a>(&'a self, pairs: &mut Vec<(&'a str, &'a str)>) -> Option<String> {
        match &self.secret {
            Some(s) if self.basic => {
                let enc = |v: &str| form(&[("v", v)])[2..].to_string();
                Some(format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", enc(&self.id), enc(s)))))
            }
            s => {
                pairs.push(("client_id", &self.id));
                if let Some(s) = s {
                    pairs.push(("client_secret", s));
                }
                None
            }
        }
    }
}

/// How a client with a secret is to show it: the form unless the service takes only the header.
pub fn basic_only(auth: &[String]) -> bool {
    // Left out, the standard's default is the header.
    !auth.iter().any(|m| m == "client_secret_post")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }
    fn described() -> Value {
        json!({
            "issuer": "https://auth.example", "authorization_endpoint": "https://auth.example/authorize?tenant=1", "token_endpoint": "https://auth.example/token",
            "registration_endpoint": "https://auth.example/register", "revocation_endpoint": "https://auth.example/revoke",
            "code_challenge_methods_supported": ["plain", "S256"], "scopes_supported": ["read", "offline_access"], "authorization_response_iss_parameter_supported": true,
        })
    }
    fn svc() -> Service {
        service(&described(), "https://auth.example", &|a| usable(a, false, false)).unwrap()
    }

    #[test]
    fn a_challenge_is_read_among_others() {
        let c = challenge(r#"Basic realm="a, b", Bearer realm="x\"y", resource_metadata="https://m.example/.well-known/oauth-protected-resource", scope="read write read", error="insufficient_scope""#);
        assert_eq!(c, Challenge { bearer: true, metadata: Some("https://m.example/.well-known/oauth-protected-resource".into()), scopes: vec!["read".into(), "write".into()], error: Some("insufficient_scope".into()) });
        assert_eq!(challenge("bearer"), Challenge { bearer: true, ..Default::default() });
        assert_eq!(challenge(r#"Digest scope="all", resource_metadata="https://evil.example""#), Challenge::default(), "another scheme's words are not Bearer's");
        assert_eq!(challenge(""), Challenge::default());
        assert_eq!(challenge("Bearer scope=read,Basic scope=write").scopes, ["read"]);
    }

    #[test]
    fn addresses_are_built_in_the_standards_order() {
        assert_eq!(resource_pages(&url("https://m.example/public/mcp?k=1")), ["https://m.example/.well-known/oauth-protected-resource/public/mcp", "https://m.example/.well-known/oauth-protected-resource"]);
        assert_eq!(resource_pages(&url("https://m.example/")), ["https://m.example/.well-known/oauth-protected-resource"]);
        assert_eq!(service_pages(&url("https://a.example")), ["https://a.example/.well-known/oauth-authorization-server", "https://a.example/.well-known/openid-configuration"]);
        assert_eq!(service_pages(&url("https://a.example/t1/")), ["https://a.example/.well-known/oauth-authorization-server/t1", "https://a.example/.well-known/openid-configuration/t1", "https://a.example/t1/.well-known/openid-configuration"]);
        assert_eq!(resource_of(&url("https://M.example/?key=secret#x")), "https://m.example");
        assert_eq!(resource_of(&url("https://m.example/mcp")), "https://m.example/mcp");
    }

    #[test]
    fn only_safe_addresses_are_followed() {
        for a in ["https://auth.example/x", "https://auth.example:8443/"] {
            assert!(usable(a, false, false).is_ok(), "{a}");
        }
        for a in ["http://auth.example/x", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "https://u:p@a.example/", "https://a.example/#x", "https://169.254.169.254/", "https://192.168.1.1/", "https://localhost/", "https://[::1]/", "https://0x7f.1/", "https://a.example/ x", ""] {
            assert!(usable(a, false, false).is_err(), "{a}");
        }
        assert!(usable("http://127.0.0.1:9/x", true, true).is_ok(), "a server on this computer may keep its sign-in there too");
        assert!(usable("http://127.0.0.1:9/x", true, false).is_err());
        assert!(usable("http://192.168.1.9/x", true, true).is_err(), "never in the clear over a network");
        assert!(usable("https://login.corp.internal/x", true, false).is_ok());
    }

    #[test]
    fn a_server_speaks_only_for_itself() {
        let doc = |r: &str| json!({ "resource": r, "authorization_servers": ["https://auth.example"], "scopes_supported": ["read"] });
        let at = url("https://m.example/a/mcp");
        for r in ["https://m.example/a/mcp", "https://m.example", "https://m.example/a"] {
            assert_eq!(resource(&doc(r), &at).unwrap().resource, r);
        }
        for r in ["https://other.example/a/mcp", "https://m.example/a/mc", "https://m.example/b", "http://m.example/a/mcp", "", "m.example"] {
            assert!(resource(&doc(r), &at).is_err(), "{r}");
        }
        assert!(resource(&json!({ "resource": "https://m.example" }), &at).is_err(), "no sign-in service named");
    }

    #[test]
    fn a_sign_in_service_must_be_who_it_says_and_protect_the_code() {
        let ok = |a: &str| usable(a, false, false);
        for other in ["https://auth.example/a", "https://auth.example.evil", "http://auth.example", "https://Auth.example"] {
            assert!(service(&described(), other, &ok).is_err(), "letter for letter: {other}");
        }
        assert_eq!(service(&described(), "https://auth.example/", &ok).unwrap().issuer, "https://auth.example", "a bare host with or without its slash");
        let mut d = described();
        d["code_challenge_methods_supported"] = json!(["plain"]);
        assert!(service(&d, "https://auth.example", &ok).is_err());
        d.as_object_mut().unwrap().remove("code_challenge_methods_supported");
        assert!(service(&d, "https://auth.example", &ok).is_err());
        let mut d = described();
        d["authorization_endpoint"] = json!("javascript:alert(1)");
        assert!(service(&d, "https://auth.example", &ok).is_err());
        let mut d = described();
        d["registration_endpoint"] = json!("http://169.254.169.254/");
        assert_eq!(service(&d, "https://auth.example", &ok).unwrap().register, None);
    }

    #[test]
    fn access_is_asked_for_as_narrowly_as_the_server_allows() {
        let s = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let svc = svc();
        assert_eq!(ask_for(&s(&["issues:read"]), &s(&["admin"]), &[], &svc), ["issues:read", "offline_access"]);
        assert_eq!(ask_for(&[], &s(&["read", "write"]), &[], &svc), ["read", "write", "offline_access"]);
        assert_eq!(ask_for(&s(&["write"]), &[], &s(&["read"]), &svc), ["read", "write", "offline_access"], "what was given before is kept");
        assert!(ask_for(&[], &[], &[], &svc).is_empty(), "nothing named: the service decides");
        assert_eq!(scopes("a \"b\" a\\c d"), ["a", "d"]);
    }

    #[test]
    fn the_page_carries_all_that_ties_the_answer_to_this_sign_in() {
        // RFC 7636, appendix B.
        assert_eq!(proof("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        let u = url(&sign_in_page(&svc(), "mini", "http://127.0.0.1:1/callback", &["read".into(), STAY.into()], "https://m.example/mcp", "st", "ver").unwrap());
        let q: std::collections::BTreeMap<_, _> = u.query_pairs().into_owned().collect();
        assert_eq!(q["tenant"], "1");
        assert_eq!(q["resource"], "https://m.example/mcp");
        assert_eq!(q["code_challenge"], proof("ver"));
        assert_eq!((q["code_challenge_method"].as_str(), q["state"].as_str(), q["scope"].as_str(), q["prompt"].as_str()), ("S256", "st", "read offline_access", "consent"));
        assert!(!u.as_str().contains("ver&") && random() != random() && random().len() == 43);
    }

    #[test]
    fn an_answer_is_used_only_from_the_service_that_was_asked() {
        let s = svc();
        let iss = "iss=https%3A%2F%2Fauth.example";
        assert_eq!(back(&format!("code=c1&state=st&{iss}"), "st", &s), Back::Code("c1".into()));
        for q in ["code=c1", &format!("code=c1&state=other&{iss}"), &format!("code=c1&state=st&state=st&{iss}"), ""] {
            assert_eq!(back(q, "st", &s), Back::NotMine, "{q}");
        }
        let failed = |q: &str, s: &Service| match back(q, "st", s) { Back::Failed(r, _) => r, o => panic!("{q}: {o:?}") };
        assert_eq!(failed("code=c1&state=st", &s), "sign_in_other", "it always names itself");
        assert_eq!(failed("code=c1&state=st&iss=https%3A%2F%2Fevil.example", &s), "sign_in_other");
        assert_eq!(failed("error=access_denied&state=st&iss=https%3A%2F%2Fevil.example", &s), "sign_in_other", "not even its error is believed");
        assert_eq!(failed(&format!("error=access_denied&state=st&{iss}"), &s), "sign_in_denied");
        let quiet = Service { names_itself: false, ..s };
        assert_eq!(back("code=c1&state=st", "st", &quiet), Back::Code("c1".into()));
        assert_eq!(failed("code=c1&state=st&iss=https%3A%2F%2Fauth.example%2F", &quiet), "sign_in_other");
    }

    #[test]
    fn keys_are_taken_only_in_the_shape_mini_can_use() {
        let k = keys(&json!({ "access_token": "abcd", "token_type": "Bearer", "expires_in": "3600", "refresh_token": "wxyz", "scope": "read" })).unwrap();
        assert_eq!(k, Keys { access: "abcd".into(), refresh: Some("wxyz".into()), expires_in: Some(3600), scopes: Some(vec!["read".into()]) });
        for v in [json!({ "access_token": "abcd" }), json!({ "access_token": "a\r\nX: y", "token_type": "bearer" }), json!({ "access_token": "abcd", "token_type": "mac" }), json!({})] {
            assert!(keys(&v).is_err(), "{v}");
        }
    }

    #[test]
    fn a_client_shows_its_secret_the_way_the_service_takes_it() {
        let c = Client { id: "a b".into(), secret: Some("s:1".into()), basic: true };
        let mut p = vec![];
        assert_eq!(c.sign(&mut p).unwrap(), format!("Basic {}", base64::engine::general_purpose::STANDARD.encode("a+b:s%3A1")));
        assert!(p.is_empty());
        let c = Client { basic: false, ..c.clone() };
        let mut p = vec![];
        assert_eq!(c.sign(&mut p), None);
        assert_eq!(p, [("client_id", "a b"), ("client_secret", "s:1")]);
        assert!(basic_only(&[]) && !basic_only(&["client_secret_post".into()]));
    }
}
