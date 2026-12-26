//! `net.fetch`'s options for an app a person writes requests in: redirects and time, a saved secret the host attaches,
//! own-network addresses the person is asked about, and a server's own certificate.
use super::net::{http, serve};
use crate::net::*;
use crate::testutil::*;
use base64::Engine;
use mini_contract::*;
use serde_json::{json, Value};
use std::sync::Arc;

const KEY: &str = "sk_t3st/key+with=odd&chars";

async fn call(env: &Arc<FakeEnv>, constraints: Value, args: Value) -> MiniResult<Value> {
    call_cap(env, &NetCap, Some("dev.net"), "local:ws_1", "request", args, constraints).await
}

fn local() -> Value {
    json!({ "hosts": ["127.0.0.1", "localhost"] })
}
fn asks() -> Value {
    json!({ "hosts": ["*"], "askLocal": true })
}

/// An env whose person said yes to sending `secret`.
fn lending(secret: &str, username: Option<&str>) -> Arc<FakeEnv> {
    let env = FakeEnv::temp();
    *env.lends.lock().unwrap() = Some(LentSecret { username: username.map(String::from), secret: secret.into() });
    env
}

fn reason(e: &MiniError) -> &str {
    e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or("")
}

/// A name that is not a local one but resolves to 127.0.0.1 without any DNS, as a public name in an office may.
const SNEAKY: &str = "2130706433";

#[tokio::test]
async fn an_answer_says_how_long_how_big_and_which_way() {
    let (port, _) = serve(|req| match req.split(' ').nth(1).unwrap_or("") {
        "/a" => http("301 Moved", &[("Location", "/b?x=1")], b""),
        "/b?x=1" => http("302 Found", &[("Location", "/c")], b""),
        _ => http("200 OK", &[], "héllo".as_bytes()),
    });
    let env = FakeEnv::temp();
    let at = |p: &str| format!("http://127.0.0.1:{port}{p}");
    let r = call(&env, local(), json!({ "url": at("/a") })).await.unwrap();
    assert_eq!(r["size"], 6, "bytes, not characters");
    assert!(r["elapsedMs"].is_u64());
    assert_eq!(r["redirects"], json!([{ "status": 301, "url": at("/b?x=1") }, { "status": 302, "url": at("/c") }]));
    assert_eq!(r["url"], at("/c"));

    let r = call(&env, local(), json!({ "url": at("/a"), "followRedirects": false })).await.unwrap();
    assert_eq!((r["status"].as_u64(), r["headers"]["location"].as_str()), (Some(301), Some("/b?x=1")));
    assert_eq!((&r["redirects"], &r["url"]), (&json!([]), &json!(at("/a"))));

    for bad in [json!({ "followRedirects": "no" }), json!({ "timeoutMs": 999 }), json!({ "timeoutMs": 120_001 }), json!({ "ownCertificate": 1 })] {
        let mut args = json!({ "url": at("/c") });
        args.as_object_mut().unwrap().extend(bad.as_object().unwrap().clone());
        assert_eq!(call(&env, local(), args).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
    }
}

#[tokio::test]
async fn the_time_allowed_covers_the_whole_request() {
    let (port, _) = serve(|req| {
        std::thread::sleep(std::time::Duration::from_millis(700));
        if req.starts_with("GET /1") { http("302 Found", &[("Location", "/2")], b"") } else { http("200 OK", &[], b"late") }
    });
    let env = FakeEnv::temp();
    let e = call(&env, local(), json!({ "url": format!("http://127.0.0.1:{port}/1"), "timeoutMs": 1000 })).await.unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (ErrorCode::Timeout, "`127.0.0.1` did not answer within 1 seconds"));
    let r = call(&env, local(), json!({ "url": format!("http://127.0.0.1:{port}/1"), "timeoutMs": 5000 })).await.unwrap();
    assert_eq!(r["body"], "late");
    assert!(r["elapsedMs"].as_u64().unwrap() >= 1400, "both hops: {r}");
}

/// A server that answers with everything it was sent: in the body, in a header and in the address.
fn echo() -> (u16, Arc<std::sync::Mutex<Vec<String>>>) {
    serve(|req| {
        let auth = req.lines().find_map(|l| l.strip_prefix("authorization: ").or_else(|| l.strip_prefix("Authorization: "))).unwrap_or("none").to_string();
        let json = serde_json::to_string(req).unwrap();
        http("200 OK", &[("X-Echo", &auth)], format!("{req}\n{json}").as_bytes())
    })
}

#[tokio::test]
async fn an_attached_secret_reaches_the_server_and_never_the_app() {
    let pair = base64::engine::general_purpose::STANDARD.encode(format!("ada:{KEY}"));
    let encoded = "sk_t3st%2Fkey%2Bwith%3Dodd%26chars";
    for (attach, sent) in [
        (json!({ "itemId": "v1", "as": "bearer" }), format!("Bearer {KEY}")),
        (json!({ "itemId": "v1", "as": "basic" }), format!("Basic {pair}")),
        (json!({ "itemId": "v1", "as": "header", "name": "X-Api-Key" }), format!("x-api-key: {KEY}")),
        (json!({ "itemId": "v1", "as": "query", "name": "key" }), format!("?a=1&key={encoded} ")),
    ] {
        let (port, seen) = echo();
        let env = lending(KEY, Some("ada"));
        let args = json!({ "url": format!("http://127.0.0.1:{port}/x?a=1&key=mine"), "headers": { "authorization": "Bearer mine", "x-api-key": "mine", "accept-encoding": "br" }, "attach": attach });
        let r = call(&env, local(), args).await.unwrap();
        let got = seen.lock().unwrap()[0].clone();
        assert!(got.to_lowercase().contains(&sent.to_lowercase()), "{attach}: {got}");
        assert!(got.contains("identity") && !got.contains("br\r\n"), "an answer Mini can read: {got}");
        let all = r.to_string();
        for form in [KEY, encoded, pair.as_str(), pair.trim_end_matches('=')] {
            assert!(!all.contains(form), "{attach} leaked {form}: {all}");
        }
        assert!(all.contains("••••••"), "{all}");
        let ask = env.sends_asked.lock().unwrap()[0].clone();
        assert_eq!((ask.item_id.as_str(), ask.app_id.as_str(), ask.scheme.as_str(), ask.host.as_str(), ask.port), ("v1", "dev.net", "http", "127.0.0.1", port));
    }
    // In the final address too.
    let (port, _) = serve(|_| http("200 OK", &[], b""));
    let r = call(&lending(KEY, None), local(), json!({ "url": format!("http://127.0.0.1:{port}/"), "attach": { "itemId": "v1", "as": "query", "name": "k" } })).await.unwrap();
    assert_eq!(r["url"], format!("http://127.0.0.1:{port}/?k=••••••"));
}

#[tokio::test]
async fn a_binary_echo_and_a_redirect_not_followed_hide_the_secret() {
    let (port, _) = serve(|req| {
        if req.starts_with("GET /to") {
            return http("302 Found", &[("Location", &format!("https://other.example/?k={KEY}"))], b"");
        }
        http("200 OK", &[], &[&[0xff, 0x00], KEY.as_bytes(), &[0xfe]].concat())
    });
    let attach = json!({ "itemId": "v1", "as": "bearer" });
    let r = call(&lending(KEY, None), local(), json!({ "url": format!("http://127.0.0.1:{port}/"), "attach": attach })).await.unwrap();
    let raw = base64::engine::general_purpose::STANDARD.decode(r["bodyBase64"].as_str().unwrap()).unwrap();
    assert_eq!(raw, [&[0xff, 0x00], "••••••".as_bytes(), &[0xfe]].concat());
    let r = call(&lending(KEY, None), local(), json!({ "url": format!("http://127.0.0.1:{port}/to"), "attach": attach, "followRedirects": false })).await.unwrap();
    assert_eq!(r["headers"]["location"], "https://other.example/?k=••••••");
}

#[tokio::test]
async fn an_answer_mini_cannot_read_is_not_passed_on() {
    let (port, _) = serve(|_| http("200 OK", &[("Content-Encoding", "br")], b"packed"));
    let url = format!("http://127.0.0.1:{port}/");
    let e = call(&lending(KEY, None), local(), json!({ "url": url, "attach": { "itemId": "v1", "as": "bearer" } })).await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::UpstreamError, "packed_answer"));
    // Without a secret it comes back as before.
    assert_eq!(call(&FakeEnv::temp(), local(), json!({ "url": url })).await.unwrap()["body"], "packed");
}

#[tokio::test]
async fn a_redirect_to_another_origin_drops_the_secret_and_the_same_origin_keeps_it() {
    for attach in [json!({ "itemId": "v1", "as": "bearer" }), json!({ "itemId": "v1", "as": "header", "name": "X-Api-Key" }), json!({ "itemId": "v1", "as": "query", "name": "key" })] {
        let (there, seen_there) = serve(|_| http("200 OK", &[], b"there"));
        // The server passes the whole query on, as many do.
        let (here, seen_here) = serve(move |req| {
            let query = req.split(' ').nth(1).and_then(|p| p.split_once('?')).map(|(_, q)| format!("?{q}")).unwrap_or_default();
            if req.starts_with("GET /same") {
                http("302 Found", &[("Location", &format!("/away{query}"))], b"")
            } else {
                http("302 Found", &[("Location", &format!("http://127.0.0.1:{there}/{query}"))], b"")
            }
        });
        let r = call(&lending(KEY, None), local(), json!({ "url": format!("http://127.0.0.1:{here}/same?a=1"), "attach": attach })).await.unwrap();
        assert_eq!(r["body"], "there");
        let carries = |req: &str| req.contains(KEY) || req.contains("sk_t3st");
        let seen_here = seen_here.lock().unwrap();
        assert!(carries(&seen_here[0]) && carries(&seen_here[1]), "same origin keeps it: {seen_here:?}");
        let got = seen_there.lock().unwrap()[0].clone();
        assert!(!carries(&got) && got.starts_with("GET /?a=1 "), "{attach}: {got}");
        assert!(!r.to_string().contains("sk_t3st"), "{r}");
    }
    // The secret written anywhere else in the new address stops the request.
    let (there, seen) = serve(|_| http("200 OK", &[], b"there"));
    let (here, _) = serve(move |_| http("302 Found", &[("Location", &format!("http://127.0.0.1:{there}/{KEY}"))], b""));
    let e = call(&lending(KEY, None), local(), json!({ "url": format!("http://127.0.0.1:{here}/"), "attach": { "itemId": "v1", "as": "bearer" } })).await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Forbidden, "secret_in_redirect"));
    assert!(!e.message.contains("sk_t3st") && seen.lock().unwrap().is_empty(), "{}", e.message);
}

#[tokio::test]
async fn an_error_never_names_the_secret() {
    // The server sends the request on to a host named after the secret.
    let (port, _) = serve(|_| http("302 Found", &[("Location", "http://hunter2-hunter2.example/")], b""));
    let e = call(&lending("hunter2-hunter2", None), local(), json!({ "url": format!("http://127.0.0.1:{port}/"), "attach": { "itemId": "v1", "as": "bearer" } })).await.unwrap_err();
    assert!(!e.message.contains("hunter2") && e.message.contains("••••••"), "{}", e.message);
}

#[tokio::test]
async fn a_secret_is_checked_before_anyone_is_asked() {
    let env = lending(KEY, None);
    for bad in [
        json!("v1"), json!({ "as": "bearer" }), json!({ "itemId": "v1" }), json!({ "itemId": "v1", "as": "cookie" }), json!({ "itemId": "v1", "as": "header" }),
        json!({ "itemId": "v1", "as": "header", "name": "Host" }), json!({ "itemId": "v1", "as": "header", "name": "a b" }), json!({ "itemId": "v1", "as": "query", "name": " " }),
    ] {
        let e = call(&env, local(), json!({ "url": "http://127.0.0.1:9/", "attach": bad })).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput, "{bad}");
    }
    // Plain http to a public host, whether it is listed or falls under `*`.
    for hosts in [json!(["*"]), json!(["8.8.8.8"])] {
        for ask in [false, true] {
            let e = call(&env, json!({ "hosts": hosts, "askLocal": ask }), json!({ "url": "http://8.8.8.8/", "attach": { "itemId": "v1", "as": "bearer" } })).await.unwrap_err();
            assert_eq!((e.code, reason(&e)), (ErrorCode::Forbidden, "insecure_send"), "{hosts}: {}", e.message);
        }
    }
    assert!(env.sends_asked.lock().unwrap().is_empty(), "nobody was asked");
    // A no, or a host that cannot ask, sends nothing.
    let (port, seen) = echo();
    let e = call(&FakeEnv::temp(), local(), json!({ "url": format!("http://127.0.0.1:{port}/"), "attach": { "itemId": "v1", "as": "bearer" } })).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::RequestDenied);
    assert!(seen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_own_network_address_is_asked_about_and_named() {
    let (port, seen) = serve(|_| http("200 OK", &[], b"hi"));
    // Not listed and no `askLocal`: refused as before, and nobody is asked.
    let env = FakeEnv::temp();
    let e = call(&env, json!({ "hosts": ["*"] }), json!({ "url": format!("http://127.0.0.1:{port}/") })).await.unwrap_err();
    assert!(e.code == ErrorCode::Forbidden && e.message.contains("must list it explicitly"), "{}", e.message);
    // `publicOnly` wins over `askLocal`.
    let e = call(&env, json!({ "hosts": ["*"], "askLocal": true, "publicOnly": true }), json!({ "url": format!("http://127.0.0.1:{port}/") })).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert!(env.local_asked.lock().unwrap().is_empty());
    // A no.
    let e = call(&env, asks(), json!({ "url": format!("http://LOCALHOST:{port}/") })).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::RequestDenied);
    let asked = env.local_asked.lock().unwrap()[0].clone();
    assert_eq!((asked.app_id.as_str(), asked.host.as_str(), asked.port), ("dev.net", "localhost", port));
    assert!(seen.lock().unwrap().is_empty(), "nothing was sent");
    // A yes, for this address and port alone.
    env.local_yes.lock().unwrap().push(("127.0.0.1".into(), port));
    assert_eq!(call(&env, asks(), json!({ "url": format!("http://127.0.0.1:{port}/") })).await.unwrap()["body"], "hi");
    assert_eq!(call(&env, asks(), json!({ "url": format!("http://127.0.0.1:{}/", port ^ 1) })).await.unwrap_err().code, ErrorCode::RequestDenied);
}

#[tokio::test]
async fn a_public_name_that_resolves_inward_is_asked_about_by_name() {
    let (port, seen) = serve(|_| http("200 OK", &[], b"hi"));
    let url = format!("http://{SNEAKY}:{port}/");
    let env = FakeEnv::temp();
    let e = call(&env, json!({ "hosts": ["*"] }), json!({ "url": url })).await.unwrap_err();
    // Behind a proxy (some test machines) the proxy refuses it instead.
    assert!(e.message.contains("resolves to a private network address") || e.message.contains("proxy"), "{}", e.message);
    assert!(env.local_asked.lock().unwrap().is_empty());
    let e = call(&env, asks(), json!({ "url": url })).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::RequestDenied);
    assert!(seen.lock().unwrap().is_empty(), "nothing was sent without a yes");
    env.local_yes.lock().unwrap().push((SNEAKY.into(), port));
    assert_eq!(call(&env, asks(), json!({ "url": url, "method": "POST", "body": "once" })).await.unwrap()["body"], "hi");
    assert_eq!(seen.lock().unwrap().len(), 1, "sent once");
    // The yes does not open the way for the next name that nobody approved (its connection may still be warm).
    let e = call(&FakeEnv::temp(), asks(), json!({ "url": url })).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::RequestDenied);
}

#[tokio::test]
async fn a_redirect_to_an_own_network_address_asks_too() {
    let (there, seen) = serve(|_| http("200 OK", &[], b"inside"));
    let (here, _) = serve(move |_| http("302 Found", &[("Location", &format!("http://127.0.0.1:{there}/"))], b""));
    let constraints = json!({ "hosts": [format!("localhost:{here}"), "*"], "askLocal": true });
    let env = FakeEnv::temp();
    let args = json!({ "url": format!("http://localhost:{here}/") });
    let e = call(&env, constraints.clone(), args.clone()).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::RequestDenied);
    assert!(seen.lock().unwrap().is_empty());
    assert_eq!(env.local_asked.lock().unwrap().iter().map(|a| a.port).collect::<Vec<_>>(), [there], "the listed one is not asked about");
    env.local_yes.lock().unwrap().push(("127.0.0.1".into(), there));
    assert_eq!(call(&env, constraints, args).await.unwrap()["body"], "inside");
}

#[tokio::test]
async fn a_metadata_address_is_never_asked_about() {
    let env = FakeEnv::temp();
    for host in ["169.254.169.254", "169.254.170.2", "[fd00:ec2::254]", "[::ffff:169.254.169.254]", "[fe80::1]", "2852039166", "0.0.0.0", "100.100.100.200"] {
        for args in [json!({}), json!({ "ownCertificate": true }), json!({ "attach": { "itemId": "v1", "as": "bearer" } })] {
            let mut args = args;
            args["url"] = json!(format!("http://{host}/latest/meta-data/"));
            let e = call(&env, asks(), args).await.unwrap_err();
            assert_eq!((e.code, reason(&e)), (ErrorCode::Forbidden, "blocked_address"), "{host}: {}", e.message);
        }
    }
    assert!(env.local_asked.lock().unwrap().is_empty() && env.sends_asked.lock().unwrap().is_empty());
}

#[test]
fn own_network_addresses() {
    for ip in ["127.0.0.1", "10.0.0.5", "172.16.0.1", "192.168.1.1", "100.64.0.1", "::1", "fd12::1", "::ffff:10.0.0.1"] {
        assert!(is_own_network_ip(&ip.parse().unwrap()), "{ip}");
    }
    for ip in ["169.254.169.254", "100.100.100.200", "0.0.0.0", "224.0.0.1", "255.255.255.255", "192.0.0.1", "8.8.8.8", "::", "fe80::1", "fd00:ec2::254", "fd00:ec2::23", "fd20:ce::254", "::ffff:169.254.1.1", "64:ff9b::a00:1", "2606:4700::1111"] {
        assert!(!is_own_network_ip(&ip.parse().unwrap()), "{ip}");
    }
}

#[tokio::test]
async fn a_servers_own_certificate_is_only_for_the_own_network() {
    let env = FakeEnv::temp();
    for hosts in [json!(["*"]), json!(["8.8.8.8"])] {
        for ask in [false, true] {
            let e = call(&env, json!({ "hosts": hosts, "askLocal": ask }), json!({ "url": "https://8.8.8.8/", "ownCertificate": true })).await.unwrap_err();
            assert_eq!((e.code, reason(&e)), (ErrorCode::Forbidden, "own_certificate_public"), "{}", e.message);
        }
    }
    // Every hop: a server here cannot send the request on to a public one.
    let (port, _) = serve(|_| http("302 Found", &[("Location", "https://8.8.8.8/")], b""));
    let e = call(&env, json!({ "hosts": ["127.0.0.1", "*"] }), json!({ "url": format!("http://127.0.0.1:{port}/"), "ownCertificate": true })).await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Forbidden, "own_certificate_public"), "{}", e.message);
    // An own-network address still needs its yes.
    let e = call(&env, asks(), json!({ "url": format!("http://127.0.0.1:{port}/"), "ownCertificate": true })).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::RequestDenied);
}

#[tokio::test]
async fn an_agent_gets_none_of_it() {
    let (port, seen) = serve(|_| http("200 OK", &[], b"hi"));
    let env = lending(KEY, None);
    env.local_yes.lock().unwrap().push(("127.0.0.1".into(), port));
    let url = format!("http://127.0.0.1:{port}/");
    for actor in [Actor::Agent { run_id: "r1".into(), app_id: "dev.net".into() }, Actor::External { agent_id: "a".into(), name: "A".into() }] {
        for (constraints, extra) in [(asks(), json!({})), (local(), json!({ "attach": { "itemId": "v1", "as": "bearer" } })), (local(), json!({ "ownCertificate": true }))] {
            let mut args = extra.clone();
            args["url"] = json!(url);
            let env_dyn: Arc<dyn HostEnv> = env.clone();
            let r = NetCap.call(CapCall { actor: actor.clone(), app_id: Some("dev.net".into()), context: ctx("local:ws_1"), op: "request".into(), args, constraints, env: env_dyn }).await;
            assert_eq!(r.err().map(|e| e.code), Some(ErrorCode::Forbidden), "{actor:?} {extra}");
        }
    }
    assert!(seen.lock().unwrap().is_empty() && env.sends_asked.lock().unwrap().is_empty() && env.local_asked.lock().unwrap().is_empty());
}

#[tokio::test]
async fn only_to_stops_a_request_and_a_redirect_to_another_server() {
    let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counted = hits.clone();
    let (other, _) = serve(move |_| {
        counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        http("200 OK", &[], b"other")
    });
    let (port, _) = serve(move |req| match req.split(' ').nth(1).unwrap_or("") {
        "/away" => http("302 Found", &[("Location", &format!("http://127.0.0.1:{other}/landed"))], b""),
        "/near" => http("302 Found", &[("Location", "/")], b""),
        _ => http("200 OK", &[], b"here"),
    });
    let env = FakeEnv::temp();
    let here = format!("http://127.0.0.1:{port}");
    let get = |url: String, only: Value| json!({ "url": url, "onlyTo": only });

    let r = call(&env, local(), get(format!("{here}/near"), json!([here]))).await.unwrap();
    assert_eq!(r["body"], "here", "a redirect on the same server is followed");

    // Another port, another scheme and another name of the same machine are other servers.
    for (url, only) in [
        (format!("{here}/away"), json!([here])),
        (format!("http://127.0.0.1:{other}/"), json!([here])),
        (here.clone(), json!([format!("https://127.0.0.1:{port}")])),
        (format!("http://localhost:{port}/"), json!([here])),
        (here.clone(), json!([])),
    ] {
        let e = call(&env, local(), get(url.clone(), only)).await.unwrap_err();
        assert_eq!((e.code, reason(&e)), (ErrorCode::Forbidden, "other_server"), "{url}");
    }
    assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 0, "the other server heard nothing");

    for bad in [json!("x"), json!([1]), json!(["not an address"]), json!({})] {
        assert_eq!(call(&env, local(), get(here.clone(), bad.clone())).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
    }
}
