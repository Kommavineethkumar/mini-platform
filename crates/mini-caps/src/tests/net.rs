use crate::net::*;
use crate::testutil::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

fn h(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

#[test]
fn host_matcher() {
    use Verdict::*;
    // Exact entries count as "listed explicitly" (so an intranet name may resolve to a private address);
    // wildcards and `*` only ever match public addresses.
    let pubx = Explicit { local: false };
    let hosts = h(&["example.com", "*.api.example.org", "Docs.Rust-Lang.org"]);
    assert_eq!(check_host(&hosts, "example.com", Some(443)), pubx);
    assert_eq!(check_host(&hosts, "EXAMPLE.com.", Some(443)), pubx); // case and trailing dot
    assert_eq!(check_host(&hosts, "docs.rust-lang.org", None), pubx);
    assert_eq!(check_host(&hosts, "www.example.com", None), Denied); // exact entry is not a wildcard
    assert_eq!(check_host(&hosts, "a.api.example.org", None), Public);
    assert_eq!(check_host(&hosts, "x.y.api.example.org", None), Public);
    assert_eq!(check_host(&hosts, "api.example.org", None), Denied); // wildcard needs a subdomain
    assert_eq!(check_host(&hosts, "evilapi.example.org", None), Denied);
    assert_eq!(check_host(&hosts, "api.example.org.evil.com", None), Denied);
    assert_eq!(check_host(&hosts, "notexample.com", None), Denied);
    assert_eq!(check_host(&hosts, "", None), Denied);
    assert_eq!(check_host(&[], "example.com", None), Denied);

    // `*` only when the grant lists it, and never for local targets
    assert_eq!(check_host(&h(&["*"]), "anything.net", Some(443)), Public);
    assert_eq!(check_host(&h(&["*"]), "127.0.0.1", Some(80)), Denied);
    assert_eq!(check_host(&h(&["*"]), "localhost", Some(80)), Denied);
    assert_eq!(check_host(&h(&["*"]), "10.1.2.3", Some(80)), Denied);
    assert_eq!(check_host(&h(&["*"]), "[::1]", Some(80)), Denied);
    assert_eq!(
        check_host(&h(&["*.example.com"]), "foo.localhost", None),
        Denied
    );

    // explicit entries allow local targets (optionally with a port)
    assert_eq!(
        check_host(&h(&["127.0.0.1"]), "127.0.0.1", Some(8080)),
        Explicit { local: true }
    );
    assert_eq!(
        check_host(&h(&["localhost:3000"]), "localhost", Some(3000)),
        Explicit { local: true }
    );
    assert_eq!(
        check_host(&h(&["localhost:3000"]), "localhost", Some(3001)),
        Denied
    );
    assert_eq!(
        check_host(&h(&["[::1]"]), "::1", Some(1)),
        Explicit { local: true }
    );
    assert_eq!(
        check_host(&h(&["example.com:8443"]), "example.com", Some(8443)),
        Explicit { local: false }
    );
    assert_eq!(
        check_host(&h(&["example.com:8443"]), "example.com", Some(443)),
        Denied
    );
    assert_eq!(
        check_host(&h(&["bad*pattern.com", "*."]), "badxpattern.com", None),
        Denied
    );
}

#[test]
fn private_ranges() {
    for ip in [
        "127.0.0.1",
        "127.9.9.9",
        "10.0.0.1",
        "172.16.0.1",
        "172.31.255.255",
        "192.168.1.1",
        "169.254.169.254",
        "0.0.0.0",
        "100.64.0.1",
        "224.0.0.1",
        "255.255.255.255",
        "::1",
        "::",
        "fc00::1",
        "fd12::1",
        "fe80::1",
        "::ffff:127.0.0.1",
        "::ffff:10.0.0.1",
        "64:ff9b::7f00:1",
    ] {
        assert!(
            is_private_ip(&ip.parse().unwrap()),
            "{ip} should be private"
        );
    }
    for ip in [
        "8.8.8.8",
        "1.1.1.1",
        "172.32.0.1",
        "100.128.0.1",
        "2606:4700::1111",
        "::ffff:8.8.8.8",
    ] {
        assert!(
            !is_private_ip(&ip.parse().unwrap()),
            "{ip} should be public"
        );
    }
    assert!(
        is_local_host("localhost")
            && is_local_host("App.LOCALHOST")
            && is_local_host("printer.local")
            && is_local_host("10.0.0.1")
    );
    assert!(!is_local_host("example.com") && !is_local_host("8.8.8.8"));
}

/// A one-connection-per-request HTTP server on 127.0.0.1. `handler(request_text) -> raw response bytes`.
pub(super) fn serve(handler: impl Fn(&str) -> Vec<u8> + Send + 'static) -> (u16, Arc<Mutex<Vec<String>>>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let seen2 = seen.clone();
    std::thread::spawn(move || {
        for stream in l.incoming() {
            let Ok(mut s) = stream else { break };
            let mut buf = Vec::new();
            let mut tmp = [0u8; 4096];
            loop {
                let n = s.read(&mut tmp).unwrap_or(0);
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&tmp[..n]);
                if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&buf[..end]).to_ascii_lowercase();
                    let cl = head
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length:"))
                        .and_then(|v| v.trim().parse::<usize>().ok())
                        .unwrap_or(0);
                    if buf.len() >= end + 4 + cl {
                        break;
                    }
                }
            }
            let req = String::from_utf8_lossy(&buf).into_owned();
            let resp = handler(&req);
            seen2.lock().unwrap().push(req);
            let _ = s.write_all(&resp);
            let _ = s.flush();
        }
    });
    (port, seen)
}

pub(super) fn http(status: &str, headers: &[(&str, &str)], body: &[u8]) -> Vec<u8> {
    let mut out = format!(
        "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    for (k, v) in headers {
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    out.push_str("\r\n");
    let mut v = out.into_bytes();
    v.extend_from_slice(body);
    v
}

async fn fetch(hosts: Value, args: Value) -> MiniResult<Value> {
    let env = FakeEnv::temp();
    call_cap(
        &env,
        &NetCap,
        Some("dev.net"),
        "local:ws_1",
        "request",
        args,
        json!({"hosts": hosts}),
    )
    .await
}

#[tokio::test]
async fn fetches_from_an_explicitly_allowed_loopback_server() {
    let (port, seen) = serve(|req| {
        let body = if req.starts_with("POST /echo") {
            json!({"ok": true}).to_string()
        } else {
            "plain".to_string()
        };
        http(
            "201 Created",
            &[
                ("Content-Type", "application/json"),
                ("X-Thing", "a"),
                ("X-Thing", "b"),
            ],
            body.as_bytes(),
        )
    });
    let url = format!("http://127.0.0.1:{port}/echo?x=1");
    let r = fetch(json!(["127.0.0.1"]), json!({"method": "post", "url": url, "headers": {"X-Test": "yes", "Content-Type": "text/plain", "Host": "evil.example"}, "body": "ping"}))
        .await
        .unwrap();
    assert_eq!(r["status"], 201);
    assert_eq!(r["headers"]["content-type"], "application/json");
    assert_eq!(r["headers"]["x-thing"], "a, b");
    assert_eq!(
        serde_json::from_str::<Value>(r["body"].as_str().unwrap()).unwrap(),
        json!({"ok": true})
    );
    let req = seen.lock().unwrap()[0].to_ascii_lowercase();
    assert!(req.starts_with("post /echo?x=1 http/1.1"), "{req}");
    assert!(
        req.contains("x-test: yes") && req.ends_with("ping"),
        "{req}"
    );
    assert!(
        !req.contains("evil.example"),
        "Host header must not be overridable: {req}"
    );

    // port-specific entry, and 4xx comes back as data
    let (port2, _) = serve(|_| http("404 Not Found", &[], b"nope"));
    let r = fetch(
        json!([format!("127.0.0.1:{port2}")]),
        json!({"url": format!("http://127.0.0.1:{port2}/missing")}),
    )
    .await
    .unwrap();
    assert_eq!(
        (r["status"].clone(), r["body"].clone()),
        (json!(404), json!("nope"))
    );
    let e = fetch(
        json!([format!("127.0.0.1:{port2}")]),
        json!({"url": format!("http://127.0.0.1:{port}/")}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);

    // binary bodies come back as base64
    let (port3, _) = serve(|_| http("200 OK", &[], &[0, 159, 146, 150, 255]));
    let r = fetch(
        json!(["localhost", "127.0.0.1"]),
        json!({"url": format!("http://127.0.0.1:{port3}/")}),
    )
    .await
    .unwrap();
    assert_eq!(r["bodyBase64"], "AJ+Slv8=");
    assert!(r.get("body").is_none());
    // bodyBase64 request
    let (port4, seen4) = serve(|_| http("200 OK", &[], b"ok"));
    fetch(
        json!(["127.0.0.1"]),
        json!({"method": "PUT", "url": format!("http://127.0.0.1:{port4}/"), "bodyBase64": "AAEC"}),
    )
    .await
    .unwrap();
    assert!(seen4.lock().unwrap()[0].starts_with("PUT /"));
}

#[tokio::test]
async fn refuses_unlisted_private_and_odd_targets() {
    let (port, seen) = serve(|_| http("200 OK", &[], b"should not be reached"));
    let local = format!("http://127.0.0.1:{port}/");
    for hosts in [
        json!([]),
        json!(["example.com"]),
        json!(["*"]),
        json!(["*.example.com"]),
        json!(["127.0.0.2"]),
    ] {
        let e = fetch(hosts.clone(), json!({"url": local}))
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "hosts {hosts}");
    }
    assert!(
        seen.lock().unwrap().is_empty(),
        "nothing may reach the server"
    );
    for url in [
        "http://localhost/",
        "http://10.0.0.1/",
        "http://192.168.0.1/",
        "http://169.254.169.254/latest/meta-data",
        "http://[::1]/",
        "http://foo.localhost/",
    ] {
        let e = fetch(json!(["*"]), json!({"url": url})).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{url}");
    }
    // schemes, credentials, methods
    for url in [
        "file:///etc/passwd",
        "ftp://example.com/x",
        "javascript:alert(1)",
        "not a url",
        "https://user:pw@example.com/",
        "https://example.com@evil.com/",
    ] {
        let e = fetch(json!(["*", "example.com"]), json!({"url": url}))
            .await
            .unwrap_err();
        assert!(
            matches!(e.code, ErrorCode::InvalidInput | ErrorCode::Forbidden),
            "{url}: {e:?}"
        );
    }
    let e = fetch(
        json!(["127.0.0.1"]),
        json!({"url": local, "method": "TRACE"}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    let e = fetch(
        json!(["127.0.0.1"]),
        json!({"url": local, "body": "a", "bodyBase64": "AA=="}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
}

#[tokio::test]
async fn redirects_are_checked_hop_by_hop() {
    // allowed redirect within the same host
    let (port, _) = serve(|req| {
        if req.starts_with("GET /a ") {
            http("302 Found", &[("Location", "/b")], b"")
        } else {
            http("200 OK", &[], b"final")
        }
    });
    let r = fetch(
        json!(["127.0.0.1"]),
        json!({"url": format!("http://127.0.0.1:{port}/a")}),
    )
    .await
    .unwrap();
    assert_eq!(r["body"], "final");
    assert!(r["url"].as_str().unwrap().ends_with("/b"));

    // redirect to a host that is not allowed
    let (port, _) = serve(|_| {
        http(
            "302 Found",
            &[("Location", "http://169.254.169.254/latest")],
            b"",
        )
    });
    let e = fetch(
        json!(["127.0.0.1"]),
        json!({"url": format!("http://127.0.0.1:{port}/")}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert!(e.message.contains("redirected"), "{}", e.message);

    // loops stop after a few hops and hand back the last redirect
    let (port, seen) = serve(|_| http("302 Found", &[("Location", "/again")], b""));
    let r = fetch(
        json!(["127.0.0.1"]),
        json!({"url": format!("http://127.0.0.1:{port}/")}),
    )
    .await
    .unwrap();
    assert_eq!(r["status"], 302);
    assert_eq!(seen.lock().unwrap().len(), 6);
}

fn has_credentials(req: &str) -> bool {
    let req = req.to_ascii_lowercase();
    req.contains("authorization:") || req.contains("cookie:")
}

/// Fetch `/` on a server that redirects to `{to_host}:{other port}`, and say whether the second server saw credentials.
async fn credentials_after_redirect(hosts: Value, to_host: &str) -> bool {
    let (port_b, seen_b) = serve(|_| http("200 OK", &[], b"final"));
    let location = format!("http://{to_host}:{port_b}/");
    let (port_a, _) = serve(move |_| http("302 Found", &[("Location", &location)], b""));
    let r = fetch(
        hosts,
        json!({"url": format!("http://127.0.0.1:{port_a}/"), "headers": {"Authorization": "Bearer secret", "Cookie": "sid=1"}}),
    )
    .await
    .unwrap();
    assert_eq!(r["body"], "final");
    let seen = seen_b.lock().unwrap();
    assert_eq!(seen.len(), 1);
    has_credentials(&seen[0])
}

#[tokio::test]
async fn a_redirect_to_another_port_drops_credentials() {
    assert!(!credentials_after_redirect(json!(["127.0.0.1"]), "127.0.0.1").await);
}

#[tokio::test]
async fn a_redirect_to_another_host_drops_credentials() {
    assert!(!credentials_after_redirect(json!(["127.0.0.1", "localhost"]), "localhost").await);
}

#[tokio::test]
async fn a_same_origin_redirect_keeps_credentials() {
    let (port, seen) = serve(|req| {
        if req.starts_with("GET /a ") {
            http("302 Found", &[("Location", "/b")], b"")
        } else {
            http("200 OK", &[], b"final")
        }
    });
    let r = fetch(
        json!(["127.0.0.1"]),
        json!({"url": format!("http://127.0.0.1:{port}/a"), "headers": {"Authorization": "Bearer secret", "Cookie": "sid=1"}}),
    )
    .await
    .unwrap();
    assert_eq!(r["body"], "final");
    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 2);
    assert!(has_credentials(&seen[1]));
}

#[tokio::test]
async fn response_size_is_limited() {
    let (port, _) = serve(|_| http("200 OK", &[], &vec![b'a'; MAX_BODY + 1]));
    let e = fetch(
        json!(["127.0.0.1"]),
        json!({"url": format!("http://127.0.0.1:{port}/")}),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::UpstreamError);
    let (port, _) = serve(|_| http("200 OK", &[], &vec![b'a'; 100_000]));
    let r = fetch(
        json!(["127.0.0.1"]),
        json!({"url": format!("http://127.0.0.1:{port}/")}),
    )
    .await
    .unwrap();
    assert_eq!(r["body"].as_str().unwrap().len(), 100_000);
}

#[test]
fn resolver_guard_blocks_names_that_resolve_inward() {
    use ureq::unversioned::resolver::Resolver;
    use ureq::unversioned::transport::NextTimeout;
    let cfg = ureq::config::Config::builder().proxy(None).build();
    let g = crate::net::GuardResolver::default();
    // `localhost` resolves to loopback: a wildcard-matched name could do the same via DNS rebinding.
    let err = g
        .resolve(
            &"http://localhost:80/".parse().unwrap(),
            &cfg,
            NextTimeout::default(),
        )
        .unwrap_err();
    assert!(
        err.to_string().contains("private network address blocked"),
        "{err}"
    );
    let err = g
        .resolve(
            &"http://127.0.0.1:80/".parse().unwrap(),
            &cfg,
            NextTimeout::default(),
        )
        .unwrap_err();
    assert!(err.to_string().contains("private"), "{err}");
    // a public literal passes straight through
    let ok = g
        .resolve(
            &"http://8.8.8.8:80/".parse().unwrap(),
            &cfg,
            NextTimeout::default(),
        )
        .unwrap();
    assert_eq!(ok.len(), 1);
}

#[test]
fn public_only_holds_an_exact_entry_to_public_addresses() {
    use Verdict::*;
    assert_eq!(narrow_public(Explicit { local: true }), Denied);
    assert_eq!(narrow_public(Explicit { local: false }), Public); // the guarded resolver then applies
    assert_eq!(narrow_public(Public), Public);
    assert_eq!(narrow_public(Denied), Denied);
}

#[tokio::test]
async fn public_only_refuses_a_listed_loopback_server() {
    let (port, seen) = serve(|_| http("200 OK", &[], b"hi"));
    let env = FakeEnv::temp();
    let url = format!("http://127.0.0.1:{port}/");
    let e = call_cap(&env, &NetCap, Some("dev.net"), "local:ws_1", "request", json!({"url": url}), json!({"hosts": ["127.0.0.1"], "publicOnly": true}))
        .await
        .unwrap_err();
    assert!(e.message.contains("local or private"), "{}", e.message);
    assert!(seen.lock().unwrap().is_empty(), "nothing was sent");
    // Without the flag the same grant still reaches it, as before.
    assert!(fetch(json!(["127.0.0.1"]), json!({"url": format!("http://127.0.0.1:{port}/")})).await.is_ok());
}
