//! `net.listen` over real sockets: only this computer, only its own name, the limits, every way to misbehave, and the port
//! free again when it stops. The calls are written by hand, so nothing between the test and the server tidies them.
use crate::listen::{stop_owned_by, ListenCap, MAX_BODY};
use crate::testutil::*;
use futures_util::StreamExt;
use mini_contract::*;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const APP: &str = "dev.listen";

struct Running {
    env: Arc<FakeEnv>,
    app: String,
    id: String,
    port: u16,
    calls: BoxStream<'static, Value>,
}

/// At most four for one app, so every test is an app of its own.
fn an_app() -> String {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    format!("{APP}.{}", N.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}

async fn serve(app: &str, args: Value) -> MiniResult<Running> {
    let env = FakeEnv::temp();
    let CapOutput::Stream(mut calls) = call_raw(&env, &ListenCap, Some(app), "w", "serve", args, json!({})).await? else { panic!("a stream") };
    let first = calls.next().await.unwrap();
    assert_eq!(first["type"], "listening");
    let port = first["port"].as_u64().unwrap() as u16;
    assert_eq!(first["url"], format!("http://127.0.0.1:{port}"));
    Ok(Running { env, app: app.into(), id: first["id"].as_str().unwrap().into(), port, calls })
}

impl Running {
    async fn op(&self, op: &str, mut args: Value) -> MiniResult<Value> {
        args["id"] = json!(self.id);
        call_cap(&self.env, &ListenCap, Some(&self.app), "w", op, args, json!({})).await
    }
    async fn raw(&self, text: &str) -> String {
        let mut tcp = TcpStream::connect(("127.0.0.1", self.port)).await.unwrap();
        tcp.write_all(text.as_bytes()).await.unwrap();
        let mut out = Vec::new();
        let _ = tokio::time::timeout(Duration::from_secs(8), tcp.read_to_end(&mut out)).await.expect("an end");
        String::from_utf8_lossy(&out).into_owned()
    }
    async fn get(&self, path: &str) -> String {
        self.raw(&format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", self.port)).await
    }
    async fn next(&mut self) -> Value {
        loop {
            let v = tokio::time::timeout(Duration::from_secs(8), self.calls.next()).await.expect("a call").unwrap();
            if v["type"] != "beat" { return v; }
        }
    }
}
const JSON: &str = "application/json";
fn answer(id: &str, path: Value, body: &str) -> Value {
    json!({ "id": id, "method": "GET", "path": path, "status": 200, "headers": [["Content-Type", JSON]], "body": body })
}
fn with(mut a: Value, more: Value) -> Value {
    for (k, v) in more.as_object().unwrap() { a[k] = v.clone(); }
    a
}
fn status(r: &str) -> u16 { r.split(' ').nth(1).and_then(|s| s.parse().ok()).unwrap_or(0) }
fn body(r: &str) -> &str { r.split_once("\r\n\r\n").map_or("", |(_, b)| b) }

#[tokio::test]
async fn gives_the_saved_answer_and_says_what_was_asked() {
    let mut s = serve(&an_app(), json!({ "answers": [answer("teas", json!(["v2", "teas"]), r#"{"count":3}"#)] })).await.unwrap();
    let r = s.raw(&format!("GET /v2/teas/?page=1 HTTP/1.1\r\nHost: localhost:{}\r\nX-Api-Key: k\r\n\r\n", s.port)).await;
    assert!(r.starts_with("HTTP/1.1 200 OK\r\n") && r.contains("Content-Length: 11\r\n") && r.contains("Connection: close"), "{r}");
    assert_eq!(body(&r), r#"{"count":3}"#);
    assert!(!r.to_lowercase().contains("access-control"), "never open to web pages");
    let call = s.next().await;
    assert_eq!((call["method"].as_str(), call["target"].as_str(), call["answer"].as_str(), call["how"].as_str()), (Some("GET"), Some("/v2/teas/?page=1"), Some("teas"), Some("normal")));
    assert_eq!(call["headers"][1], json!(["X-Api-Key", "k"]));

    let r = s.get("/v2/users").await;
    assert_eq!((status(&r), body(&r)), (404, r#"{"error":"No answer saved for GET /v2/users"}"#));
    let call = s.next().await;
    assert_eq!((call["how"].as_str(), call["answer"].is_null()), (Some("none"), true));
}

#[tokio::test]
async fn the_most_exact_answer_wins_and_path_values_are_echoed() {
    let any = |was: &str| json!({ "any": "id", "was": was });
    let s = serve(&an_app(), json!({ "answers": [
        answer("one", json!(["users", any("1")]), r#"{"who":"one","id":"{{id}}"}"#),
        answer("two", json!(["users", any("2")]), r#"{"who":"two"}"#),
        answer("me", json!(["users", "me"]), r#"{"who":"me"}"#),
        with(answer("old", json!(["users", any("")]), r#"{"who":"old"}"#), json!({ "query": [["state", "old"]] })),
        answer("file", json!(["files", { "any": "name", "before": "", "after": ".json" }]), "{{name}}"),
        with(answer("made", json!(["users"]), "{}"), json!({ "method": "POST", "status": 201 })),
    ] })).await.unwrap();
    for (path, want) in [("/users/2", r#"{"who":"two"}"#), ("/users/7", r#"{"who":"one","id":"7"}"#), ("/users/a%22b", r#"{"who":"one","id":"a\"b"}"#), ("/users/me", r#"{"who":"me"}"#), ("/users/9?state=old", r#"{"who":"old"}"#), ("/files/tea.json", "tea")] {
        assert_eq!(body(&s.get(path).await), want, "{path}");
    }
    assert_eq!(status(&s.get("/files/tea.xml").await), 404);
    assert_eq!(status(&s.get("/users/1/posts").await), 404);
    let post = |b: &str| format!("POST /users HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n{b}", s.port);
    assert_eq!(status(&s.raw(&post("Content-Length: 2\r\n\r\n{}")).await), 201);
    let head = s.raw(&format!("HEAD /users/2 HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", s.port)).await;
    assert!(head.contains("Content-Length: 13") && body(&head).is_empty(), "{head}");
}

#[tokio::test]
async fn every_way_to_misbehave() {
    let good = r#"{"teas":["Assam"]}"#;
    let mood = |id: &str, more: Value| with(answer(id, json!([id]), good), more);
    let mut s = serve(&an_app(), json!({ "answers": [
        mood("slow", json!({ "mood": "slow", "seconds": 1 })), mood("fail", json!({ "mood": "fail" })), mood("busy", json!({ "mood": "busy", "seconds": 7 })),
        mood("expired", json!({ "mood": "expired" })), mood("drop", json!({ "mood": "drop" })), mood("broken", json!({ "mood": "broken" })),
        mood("twice", json!({ "mood": "fail", "times": 2 })), with(answer("word", json!(["word"]), "\"abcd\""), json!({ "mood": "broken" })),
    ] })).await.unwrap();
    let from = Instant::now();
    assert_eq!(body(&s.get("/slow").await), good);
    assert!(from.elapsed() >= Duration::from_secs(1));
    assert_eq!((s.next().await["how"].as_str(), status(&s.get("/fail").await)), (Some("slow"), 500));
    let busy = s.get("/busy").await;
    assert!(status(&busy) == 429 && busy.contains("Retry-After: 7\r\n"), "{busy}");
    let expired = s.get("/expired").await;
    assert!(status(&expired) == 401 && expired.contains("WWW-Authenticate: Bearer"), "{expired}");
    assert_eq!(s.get("/drop").await, "", "hung up without a word");
    for path in ["/broken", "/word"] {
        let r = s.get(path).await;
        assert!(status(&r) == 200 && !body(&r).is_empty() && serde_json::from_str::<Value>(body(&r)).is_err(), "{r}");
    }
    assert_eq!([status(&s.get("/twice").await), status(&s.get("/twice").await), status(&s.get("/twice").await)], [500, 500, 200]);
    // Chosen again, it starts again; so does everything after "Start over".
    s.op("update", json!({ "reset": true })).await.unwrap();
    assert_eq!(status(&s.get("/twice").await), 500);
    s.op("update", json!({ "down": true })).await.unwrap();
    assert_eq!(status(&s.get("/broken").await), 503);
    assert_eq!(status(&s.get("/nowhere").await), 503);
    s.op("update", json!({ "down": false, "answers": [mood("fail", json!({}))] })).await.unwrap();
    assert_eq!(body(&s.get("/fail").await), good);
}

#[tokio::test]
async fn answers_fast() {
    let s = serve(&an_app(), json!({ "answers": [answer("a", json!(["a"]), "{}")] })).await.unwrap();
    let from = Instant::now();
    for _ in 0..50 { assert_eq!(status(&s.get("/a").await), 200); }
    assert!(from.elapsed() < Duration::from_secs(1), "{:?} for 50", from.elapsed());
}

#[tokio::test]
async fn only_this_computer_by_its_own_name_and_no_web_page() {
    let mut s = serve(&an_app(), json!({ "answers": [answer("a", json!(["a"]), "{}")] })).await.unwrap();
    // Bound to 127.0.0.1 and nothing wider: the other loopback addresses do not answer (Linux has them all).
    if cfg!(target_os = "linux") {
        assert!(TcpStream::connect(("127.0.0.2", s.port)).await.is_err());
    }
    let ask = |host: &str, more: &str| format!("GET /a HTTP/1.1\r\n{host}{more}\r\n");
    let own = format!("Host: 127.0.0.1:{}\r\n", s.port);
    let rebound = format!("Host: evil.example:{}\r\n", s.port);
    for bad in [ask(&rebound, ""), ask("Host: 127.0.0.1\r\n", ""), ask("", ""), ask(&own, &own), ask(&own, "Origin: https://evil.example\r\n"), ask(&own, "Origin: null\r\n"), ask(&own, "Sec-Fetch-Site: cross-site\r\n"), ask(&own, "Sec-Fetch-Site: same-site\r\n")] {
        let r = s.raw(&bad).await;
        assert!(status(&r) == 403 && !r.to_lowercase().contains("access-control"), "{bad}{r}");
        assert_eq!(s.next().await["how"], "refused");
    }
    assert_eq!(status(&s.raw(&ask(&own, "Sec-Fetch-Site: none\r\n")).await), 200);
    // What a proxy is asked.
    assert_eq!(status(&s.raw(&format!("GET http://example.com/a HTTP/1.1\r\n{own}\r\n")).await), 400);
    assert_eq!(status(&s.raw(&format!("CONNECT example.com:443 HTTP/1.1\r\n{own}\r\n")).await), 400);
}

#[tokio::test]
async fn limits_on_what_a_program_sends() {
    let mut s = serve(&an_app(), json!({ "answers": [with(answer("a", json!(["a"]), "{}"), json!({ "method": "POST" }))] })).await.unwrap();
    let port = s.port;
    let post = |more: &str, b: &str| format!("POST /a HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{more}\r\n{b}");
    let big = post(&format!("Content-Length: {}\r\n", MAX_BODY + 1), "");
    let headers = post(&format!("X-Long: {}\r\n", "x".repeat(40_000)), "");
    let many = post(&"X-A: 1\r\n".repeat(120), "");
    let chunky = post("Transfer-Encoding: chunked\r\n", "5\r\nhello\r\n6;x=1\r\n world\r\n0\r\n\r\n");
    let huge_chunk = post("Transfer-Encoding: chunked\r\n", "fffffff\r\n");
    let both = post("Transfer-Encoding: chunked\r\nContent-Length: 3\r\n", "0\r\n\r\n");
    let twice = post("Content-Length: 1\r\nContent-Length: 2\r\n", "ab");
    let expects = post("Expect: 100-continue\r\nContent-Length: 2\r\n", "{}");
    assert_eq!(status(&s.raw(&big).await), 413);
    assert_eq!(status(&s.raw(&headers).await), 431);
    assert_eq!(status(&s.raw(&many).await), 431);
    assert_eq!(status(&s.raw(&huge_chunk).await), 413);
    assert_eq!(status(&s.raw(&both).await), 400);
    assert_eq!(status(&s.raw(&twice).await), 400);
    assert_eq!(status(&s.raw("nonsense\r\n\r\n").await), 400);
    assert_eq!(status(&s.raw(&chunky).await), 200);
    let call = s.next().await;
    assert_eq!((call["body"].as_str(), call["bodySize"].as_u64()), (Some("hello world"), Some(11)));
    let r = s.raw(&expects).await;
    assert!(r.starts_with("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK"), "{r}");
    let long = "y".repeat(100_000);
    s.next().await;
    assert_eq!(status(&s.raw(&post(&format!("Content-Length: {}\r\n", long.len()), &long)).await), 200);
    let call = s.next().await;
    assert_eq!((call["body"].as_str().map(str::len), call["bodySize"].as_u64()), (Some(64 * 1024), Some(100_000)));
}

#[tokio::test]
async fn answers_that_could_open_or_break_it_are_refused_or_left_out() {
    let s = serve(&an_app(), json!({ "answers": [with(answer("a", json!(["a"]), "{}"), json!({ "headers": [["Access-Control-Allow-Origin", "*"], ["Content-Length", "999"], ["Transfer-Encoding", "chunked"], ["X-Tea", "Assam"]] }))] })).await.unwrap();
    let r = s.get("/a").await;
    assert!(r.contains("X-Tea: Assam") && r.contains("Content-Length: 2\r\n") && !r.contains("999") && !r.contains("chunked") && !r.contains("Allow-Origin"), "{r}");
    let bad = [json!({ "headers": [["X-Tea", "a\r\nX-Evil: 1"]] }), json!({ "headers": [["X Tea", "a"]] }), json!({ "status": 100 }), json!({ "status": 99999 }), json!({ "mood": "angry" }), json!({ "path": "/a" }), json!({ "body": "x".repeat(1024 * 1024 + 1) }), json!({ "id": "" })];
    for more in bad {
        let e = serve(&an_app(), json!({ "answers": [with(answer("a", json!(["a"]), "{}"), more.clone())] })).await.err().unwrap_or_else(|| panic!("taken: {more}"));
        assert_eq!(e.code, ErrorCode::InvalidInput);
    }
}

#[tokio::test]
async fn ports_and_stopping() {
    const MINE: &str = "dev.listen.ports";
    for port in [1u64, 80, 1023, 70000] {
        assert_eq!(serve(MINE, json!({ "port": port })).await.err().unwrap().code, ErrorCode::InvalidInput);
    }
    let first = serve(MINE, json!({})).await.unwrap();
    let port = first.port;
    let e = serve(MINE, json!({ "port": port })).await.err().unwrap();
    assert_eq!((e.code, e.detail.as_ref().map(|d| d["reason"].clone())), (ErrorCode::Conflict, Some(json!("port_taken"))));
    // Another app can neither change nor stop it.
    for op in ["update", "stop"] {
        let _ = call_cap(&first.env, &ListenCap, Some("dev.other"), "w", op, json!({ "id": first.id, "down": true }), json!({})).await;
    }
    assert_eq!(status(&first.get("/x").await), 404);
    // Stop answers when the port is free, so the same address can be opened at once.
    first.op("stop", json!({})).await.unwrap();
    assert!(TcpStream::connect(("127.0.0.1", port)).await.is_err());
    let again = serve(MINE, json!({ "port": port })).await.unwrap();
    assert_eq!(again.port, port);
    assert_eq!(first.op("update", json!({})).await.unwrap_err().code, ErrorCode::NotFound);
    // The view that held the stream is gone: so is the server, a call it was answering with it.
    let slow = with(answer("a", json!(["a"]), "{}"), json!({ "mood": "slow", "seconds": 30 }));
    again.op("update", json!({ "answers": [slow] })).await.unwrap();
    let mut waiting = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    waiting.write_all(format!("GET /a HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").as_bytes()).await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    drop(again);
    let mut out = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(2), waiting.read_to_end(&mut out)).await.expect("cut off");
    assert!(out.is_empty());
    assert!(TcpStream::connect(("127.0.0.1", port)).await.is_err());
    // At most four for one app, and the host ends them all when it stops the app.
    let mut all = Vec::new();
    for _ in 0..4 { all.push(serve(MINE, json!({})).await.unwrap()); }
    assert_eq!(serve(MINE, json!({})).await.err().unwrap().code, ErrorCode::Conflict);
    assert_eq!(stop_owned_by(MINE), 4);
    tokio::time::sleep(Duration::from_millis(100)).await;
    for s in &all { assert!(TcpStream::connect(("127.0.0.1", s.port)).await.is_err()); }
}

#[tokio::test]
async fn agents_and_anyone_but_the_app_are_refused() {
    let env = FakeEnv::temp();
    for actor in [Actor::Agent { run_id: "r".into(), app_id: APP.into() }, Actor::External { agent_id: "x".into(), name: "X".into() }, Actor::User, Actor::System, Actor::App { app_id: "dev.other".into() }] {
        for op in ["serve", "update", "stop"] {
            let env: Arc<dyn HostEnv> = env.clone();
            let call = CapCall { actor: actor.clone(), app_id: Some(APP.into()), context: ctx("w"), op: op.into(), args: json!({ "id": "x" }), constraints: json!({}), env };
            assert_eq!(ListenCap.call(call).await.err().unwrap().code, ErrorCode::Forbidden, "{actor:?} {op}");
        }
    }
}
