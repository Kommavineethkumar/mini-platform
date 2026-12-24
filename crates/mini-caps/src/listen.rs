//! `net.listen` (CONTRACT § 3.0.5): an app stands in for another server on this computer, for a person who tests a program of
//! their own. It hands over a table of answers; other programs on this computer ask on `http://127.0.0.1:PORT` and get them.
//!
//! The table is matched here and not in the app: an answer never waits for a view that is hidden or busy, and nothing the
//! caller sends can make the app do anything. The app hears of each call afterwards.
//!
//! What it can never be: reachable from another device (only 127.0.0.1 is bound), reachable from a web page (the name asked
//! for has to be this address, which stops DNS rebinding, and a call a page made is turned away; there are no CORS headers),
//! a proxy, a file server, or something that outlives the view that started it. The server lives exactly as long as the
//! answer of `serve`, a stream: when the view closes, the app is stopped or Mini quits, the stream is dropped and the port is
//! free. Who may call is decided by the host first (`mini-host/src/caps.rs`, `refuse_listen`), and agents are refused here too.
//!
//! The HTTP is deliberately small: one request for each connection, which is then closed.
use crate::util::*;
use futures_util::stream;
use mini_contract::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch, Semaphore};

pub const CAPABILITY: &str = "net.listen";
const MAX_SERVERS: usize = 4;
const MAX_ANSWERS: usize = 300;
const MAX_ANSWER_BODY: usize = 1024 * 1024;
const MAX_TABLE: usize = 4 * 1024 * 1024;
const MAX_HEAD: usize = 32 * 1024;
const MAX_HEADERS: usize = 100;
pub const MAX_BODY: usize = 1024 * 1024;
/// How much of what a program sent is passed on to the app.
const BODY_SHOWN: usize = 64 * 1024;
/// Connections answered at once. More wait their turn in the system's own queue.
const MAX_CONNECTIONS: usize = 64;
const MAX_SLOW: u64 = 60;
const HEAD_TIME: Duration = Duration::from_secs(10);
const BODY_TIME: Duration = Duration::from_secs(30);
/// An empty word on the stream, so a view that is gone without a goodbye is noticed.
const BEAT: Duration = Duration::from_secs(5);
/// Written by this server itself, or able to open it to web pages: never taken from an answer.
const OWN_HEADERS: &[&str] = &["connection", "content-encoding", "content-length", "date", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade"];

// ---------------------------------------------------------------- the table

#[derive(Debug, Clone, PartialEq)]
enum Seg {
    Is(String),
    /// Any value. `was` is the value this answer was saved with: asked for exactly, it wins over another answer's.
    Any { name: String, before: String, after: String, was: String },
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Mood { Normal, Slow, Fail, Busy, Expired, Drop, Broken }

#[derive(Debug, Clone, PartialEq)]
struct Answer {
    id: String,
    method: String,
    path: Vec<Seg>,
    query: Vec<(String, Option<String>)>,
    status: u16,
    headers: Vec<(String, String)>,
    body: String,
    mood: Mood,
    seconds: u64,
    /// The mood holds for this many calls and then the answer is normal. 0: always.
    times: u64,
}

#[derive(Default)]
struct Board {
    answers: Vec<Answer>,
    counts: HashMap<String, u64>,
    down: bool,
}

fn token(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
}

fn text(v: &Value, key: &str, max: usize) -> MiniResult<String> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(String::new()),
        Some(Value::String(s)) if s.len() <= max => Ok(s.clone()),
        _ => Err(MiniError::invalid(format!("`{key}` of an answer must be a text of at most {max} bytes"))),
    }
}

fn read_answer(v: &Value) -> MiniResult<Answer> {
    let id = text(v, "id", 100)?;
    if id.is_empty() {
        return Err(MiniError::invalid("Every answer needs an `id`"));
    }
    let method = text(v, "method", 20)?.to_ascii_uppercase();
    if !token(&method) {
        return Err(MiniError::invalid("`method` of an answer must be one like GET"));
    }
    let path = v.get("path").and_then(Value::as_array).filter(|p| p.len() <= 60).ok_or_else(|| MiniError::invalid("`path` of an answer must be a list of its parts"))?;
    let path = path
        .iter()
        .map(|p| match p {
            Value::String(s) if s.len() <= 1000 => Ok(Seg::Is(s.clone())),
            Value::Object(_) => Ok(Seg::Any { name: text(p, "any", 100)?, before: text(p, "before", 200)?, after: text(p, "after", 200)?, was: text(p, "was", 1000)? }),
            _ => Err(MiniError::invalid("A part of `path` must be a text, or `{any}`")),
        })
        .collect::<MiniResult<Vec<_>>>()?;
    let pairs = |key: &str| match v.get(key) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(a)) if a.len() <= 60 => a
            .iter()
            .map(|p| match (p.get(0).and_then(Value::as_str), p.get(1)) {
                (Some(k), Some(Value::String(x))) if k.len() + x.len() <= 8192 => Ok((k.to_string(), Some(x.clone()))),
                (Some(k), None | Some(Value::Null)) => Ok((k.to_string(), None)),
                _ => Err(MiniError::invalid(format!("`{key}` of an answer must be a list of [name, value]"))),
            })
            .collect::<MiniResult<Vec<_>>>(),
        Some(_) => Err(MiniError::invalid(format!("`{key}` of an answer must be a list of at most 60 [name, value]"))),
    };
    let mut headers = Vec::new();
    for (name, value) in pairs("headers")? {
        let (low, value) = (name.to_ascii_lowercase(), value.unwrap_or_default());
        if !token(&name) || value.bytes().any(|b| b < 32 && b != b'\t' || b == 127) {
            return Err(MiniError::invalid("A header of an answer has a name or a value that cannot be sent"));
        }
        if !OWN_HEADERS.contains(&low.as_str()) && !low.starts_with("access-control-") {
            headers.push((name, value));
        }
    }
    let status = opt_u64(v, "status")?.unwrap_or(200);
    if !(200..=599).contains(&status) {
        return Err(MiniError::invalid("`status` of an answer must be from 200 to 599"));
    }
    let mood = match opt_str(v, "mood").unwrap_or("normal") {
        "normal" => Mood::Normal,
        "slow" => Mood::Slow,
        "fail" => Mood::Fail,
        "busy" => Mood::Busy,
        "expired" => Mood::Expired,
        "drop" => Mood::Drop,
        "broken" => Mood::Broken,
        _ => return Err(MiniError::invalid("`mood` must be normal, slow, fail, busy, expired, drop or broken")),
    };
    Ok(Answer {
        id, method, path, headers, mood,
        query: pairs("query")?,
        status: status as u16,
        body: text(v, "body", MAX_ANSWER_BODY)?,
        seconds: opt_u64(v, "seconds")?.unwrap_or(2).clamp(1, if mood == Mood::Slow { MAX_SLOW } else { 3600 }),
        times: opt_u64(v, "times")?.unwrap_or(0),
    })
}

fn read_answers(args: &Value) -> MiniResult<Option<Vec<Answer>>> {
    let Some(list) = args.get("answers").filter(|v| !v.is_null()) else { return Ok(None) };
    let list = list.as_array().filter(|a| a.len() <= MAX_ANSWERS).ok_or_else(|| MiniError::invalid(format!("`answers` must be a list of at most {MAX_ANSWERS}")))?;
    let out = list.iter().map(read_answer).collect::<MiniResult<Vec<_>>>()?;
    if out.iter().map(|a| a.body.len()).sum::<usize>() > MAX_TABLE {
        return Err(MiniError::invalid("The answers together are larger than 4 MB"));
    }
    Ok(Some(out))
}

fn decode(s: &str, plus: bool) -> String {
    let b = s.as_bytes();
    let (mut out, mut i) = (Vec::with_capacity(b.len()), 0);
    while i < b.len() {
        let hex = |x: u8| (x as char).to_digit(16);
        match (b[i], b.get(i + 1).copied().and_then(hex), b.get(i + 2).copied().and_then(hex)) {
            (b'%', Some(h), Some(l)) => { out.push((h * 16 + l) as u8); i += 3; }
            (b'+', ..) if plus => { out.push(b' '); i += 1; }
            (c, ..) => { out.push(c); i += 1; }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The parts of a path. A `/` at the end says nothing.
fn parts(path: &str) -> Vec<String> {
    let p = path.trim_start_matches('/').trim_end_matches('/');
    if p.is_empty() { Vec::new() } else { p.split('/').map(|s| decode(s, false)).collect() }
}

fn query_of(q: &str) -> Vec<(String, String)> {
    q.split('&').filter(|p| !p.is_empty()).map(|p| { let (k, v) = p.split_once('=').unwrap_or((p, "")); (decode(k, true), decode(v, true)) }).collect()
}

type Values = Vec<(String, String)>;

/// How exactly an answer fits, part by part, and what stood in its open places. `None`: it does not fit.
fn fits(a: &Answer, path: &[String], query: &[(String, String)]) -> Option<(Vec<u8>, Values)> {
    if a.path.len() != path.len() {
        return None;
    }
    let (mut score, mut values) = (Vec::with_capacity(path.len() + 1), Vec::new());
    for (seg, got) in a.path.iter().zip(path) {
        match seg {
            Seg::Is(s) if s == got => score.push(3),
            Seg::Is(_) => return None,
            Seg::Any { name, before, after, was } => {
                let inner = got.strip_prefix(before.as_str())?.strip_suffix(after.as_str()).filter(|s| !s.is_empty())?;
                score.push(if inner == was { 2 } else { 1 });
                if !name.is_empty() {
                    values.push((name.clone(), inner.to_string()));
                }
            }
        }
    }
    if !a.query.iter().all(|(k, v)| query.iter().any(|(gk, gv)| gk == k && v.as_ref().is_none_or(|v| v == gv))) {
        return None;
    }
    score.push(a.query.len().min(255) as u8);
    Some((score, values))
}

/// The answer that fits most exactly; of two that fit alike, the first. A HEAD without one of its own is a GET with no body.
fn find<'a>(answers: &'a [Answer], method: &str, path: &[String], query: &[(String, String)]) -> Option<(&'a Answer, Values)> {
    let best = |method: &str| {
        let mut best: Option<(&Answer, Vec<u8>, Values)> = None;
        for a in answers.iter().filter(|a| a.method == method) {
            if let Some((score, values)) = fits(a, path, query) {
                if best.as_ref().is_none_or(|(_, s, _)| score > *s) {
                    best = Some((a, score, values));
                }
            }
        }
        best.map(|(a, _, v)| (a, v))
    };
    best(method).or_else(|| if method == "HEAD" { best("GET") } else { None })
}

// ---------------------------------------------------------------- one call

struct Request {
    method: String,
    target: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}
impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

struct Reply {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}
fn plain(status: u16, message: &str) -> Reply {
    Reply { status, headers: vec![("Content-Type".into(), "application/json".into())], body: json!({ "error": message }).to_string().into_bytes() }
}

/// What a request has to be before it is looked at. `Err(None)`: hang up without a word.
type Refused = Option<Reply>;

fn read_head(raw: &[u8]) -> Result<Request, Refused> {
    let bad = |m: &str| Some(plain(400, m));
    let head = String::from_utf8_lossy(raw);
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or("").split(' ');
    let (method, target, version) = (first.next().unwrap_or(""), first.next().unwrap_or(""), first.next().unwrap_or(""));
    if !token(method) || !matches!(version, "HTTP/1.1" | "HTTP/1.0") || first.next().is_some() {
        return Err(bad("This is not an HTTP/1.1 request"));
    }
    // `GET http://other.example/` is what a proxy is asked. This is none.
    if !target.starts_with('/') || target.bytes().any(|b| b <= 32 || b == 127) {
        return Err(bad("The address has to start with /"));
    }
    let mut headers = Vec::new();
    for line in lines.take_while(|l| !l.is_empty()) {
        let Some((k, v)) = line.split_once(':').filter(|(k, _)| token(k)) else { return Err(bad("One of the headers cannot be read")) };
        if headers.len() >= MAX_HEADERS {
            return Err(Some(plain(431, "Too many headers")));
        }
        headers.push((k.to_string(), v.trim().to_string()));
    }
    Ok(Request { method: method.into(), target: target.into(), headers, body: Vec::new() })
}

/// Reads one more piece into `buf`. `false`: the program hung up.
async fn more(tcp: &mut TcpStream, buf: &mut Vec<u8>) -> bool {
    let mut piece = [0u8; 16 * 1024];
    match tcp.read(&mut piece).await {
        Ok(n @ 1..) => { buf.extend_from_slice(&piece[..n]); true }
        _ => false,
    }
}

async fn read_chunks(tcp: &mut TcpStream, mut buf: Vec<u8>) -> Result<Vec<u8>, Refused> {
    let (mut out, bad) = (Vec::new(), || Some(plain(400, "The body cannot be read")));
    loop {
        let end = loop {
            if let Some(i) = buf.windows(2).position(|w| w == b"\r\n") { break i; }
            if buf.len() > 1024 { return Err(bad()); }
            if !more(tcp, &mut buf).await { return Err(None); }
        };
        let line = String::from_utf8_lossy(&buf[..end]).into_owned();
        let size = usize::from_str_radix(line.split(';').next().unwrap_or("").trim(), 16).map_err(|_| bad())?;
        buf.drain(..end + 2);
        if size == 0 {
            // What may stand after the last piece is of no use here.
            return Ok(out);
        }
        if size > MAX_BODY || out.len() + size > MAX_BODY { return Err(Some(plain(413, "The body is larger than 1 MB"))); }
        while buf.len() < size + 2 {
            if !more(tcp, &mut buf).await { return Err(None); }
        }
        if &buf[size..size + 2] != b"\r\n" { return Err(bad()); }
        out.extend_from_slice(&buf[..size]);
        buf.drain(..size + 2);
    }
}

async fn read_request(tcp: &mut TcpStream) -> Result<Request, Refused> {
    let mut buf = Vec::new();
    let end = tokio::time::timeout(HEAD_TIME, async {
        loop {
            if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") { return Ok(i); }
            if buf.len() > MAX_HEAD { return Err(Some(plain(431, "The headers are too large"))); }
            if !more(tcp, &mut buf).await { return Err(None); }
        }
    })
    .await
    .map_err(|_| None)??;
    if end > MAX_HEAD {
        return Err(Some(plain(431, "The headers are too large")));
    }
    let mut req = read_head(&buf[..end + 2])?;
    let rest = buf.split_off(end + 4);
    let lengths: Vec<_> = req.headers.iter().filter(|(k, _)| k.eq_ignore_ascii_case("content-length")).map(|(_, v)| v.clone()).collect();
    let chunked = match req.header("transfer-encoding") {
        None => false,
        Some(t) if t.eq_ignore_ascii_case("chunked") && lengths.is_empty() => true,
        Some(_) => return Err(Some(plain(400, "The body cannot be read"))),
    };
    let length = match lengths.as_slice() {
        [] => 0,
        [one] if !one.is_empty() && one.bytes().all(|b| b.is_ascii_digit()) => one.parse::<usize>().unwrap_or(usize::MAX),
        _ => return Err(Some(plain(400, "The length of the body cannot be read"))),
    };
    if length > MAX_BODY {
        return Err(Some(plain(413, "The body is larger than 1 MB")));
    }
    if (length > 0 || chunked) && req.header("expect").is_some_and(|e| e.eq_ignore_ascii_case("100-continue")) && tcp.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await.is_err() {
        return Err(None);
    }
    req.body = tokio::time::timeout(BODY_TIME, async {
        if chunked { return read_chunks(tcp, rest).await; }
        let mut body = rest;
        while body.len() < length {
            if !more(tcp, &mut body).await { return Err(None); }
        }
        body.truncate(length);
        Ok(body)
    })
    .await
    .map_err(|_| None)??;
    Ok(req)
}

/// Is this call one a program on this computer made, by the address the person copied? `Some` says why not.
fn stranger(req: &Request, port: u16) -> Option<&'static str> {
    let own = |h: &str| h.eq_ignore_ascii_case(&format!("127.0.0.1:{port}")) || h.eq_ignore_ascii_case(&format!("localhost:{port}"));
    let hosts: Vec<_> = req.headers.iter().filter(|(k, _)| k.eq_ignore_ascii_case("host")).collect();
    // A name that was pointed at this computer (DNS rebinding) is still the name in `Host`.
    if hosts.len() != 1 || !own(&hosts[0].1) {
        return Some("name");
    }
    let from_page = req.header("origin").is_some_and(|o| !o.strip_prefix("http://").is_some_and(own)) || req.header("sec-fetch-site").is_some_and(|s| !matches!(s, "same-origin" | "none"));
    from_page.then_some("page")
}

/// The values of the path, put where the answer names them. In JSON they are written as JSON writes a text.
fn echo(body: &str, values: &Values, is_json: bool) -> String {
    values.iter().fold(body.to_string(), |out, (name, value)| {
        let v = if is_json { let q = json!(value).to_string(); q[1..q.len() - 1].to_string() } else { value.clone() };
        out.replace(&format!("{{{{{name}}}}}"), &v)
    })
}

/// The first half of the text, and an end that no reader of JSON gets past.
fn broken(body: &str) -> String {
    let mut half = body.len() / 2;
    while !body.is_char_boundary(half) { half -= 1; }
    format!("{}{{\"cut", &body[..half])
}

fn normal(a: &Answer, values: &Values) -> Reply {
    let is_json = a.headers.iter().any(|(k, v)| k.eq_ignore_ascii_case("content-type") && v.contains("json"));
    Reply { status: a.status, headers: a.headers.clone(), body: echo(&a.body, values, is_json).into_bytes() }
}

/// What to say, whether to wait first, and what the app is told of it.
fn decide(board: &mut Board, req: &Request) -> (Option<Reply>, Duration, Value) {
    let (path, query) = req.target.split_once('?').unwrap_or((&req.target, ""));
    let now = Duration::ZERO;
    let found = find(&board.answers, &req.method, &parts(path), &query_of(query)).map(|(a, v)| (a.clone(), v));
    let n = found.as_ref().map(|(a, _)| { let n = board.counts.entry(a.id.clone()).or_default(); *n += 1; *n });
    let id = found.as_ref().map(|(a, _)| a.id.clone());
    if board.down {
        return (Some(plain(503, "Everything is down")), now, json!({ "answer": id, "n": n, "how": "down", "status": 503 }));
    }
    let Some((a, values)) = found else {
        return (Some(plain(404, &format!("No answer saved for {} {path}", req.method))), now, json!({ "how": "none", "status": 404 }));
    };
    let mood = if a.times > 0 && n.unwrap_or(0) > a.times { Mood::Normal } else { a.mood };
    let (how, reply, wait) = match mood {
        Mood::Normal => ("normal", Some(normal(&a, &values)), now),
        Mood::Slow => ("slow", Some(normal(&a, &values)), Duration::from_secs(a.seconds)),
        Mood::Fail => ("fail", Some(plain(500, "Something went wrong")), now),
        Mood::Busy => {
            let mut r = plain(429, "Too many requests");
            r.headers.push(("Retry-After".into(), a.seconds.to_string()));
            ("busy", Some(r), now)
        }
        Mood::Expired => {
            let mut r = plain(401, "The sign-in has expired");
            r.headers.push(("WWW-Authenticate".into(), "Bearer error=\"invalid_token\"".into()));
            ("expired", Some(r), now)
        }
        Mood::Drop => ("drop", None, now),
        Mood::Broken => {
            let mut r = normal(&a, &values);
            r.body = broken(&String::from_utf8_lossy(&r.body)).into_bytes();
            ("broken", Some(r), now)
        }
    };
    let status = reply.as_ref().map(|r| r.status);
    (reply, wait, json!({ "answer": id, "n": n, "how": how, "status": status, "seconds": (mood == Mood::Slow).then_some(a.seconds) }))
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK", 201 => "Created", 202 => "Accepted", 204 => "No Content", 301 => "Moved Permanently", 302 => "Found", 304 => "Not Modified",
        400 => "Bad Request", 401 => "Unauthorized", 403 => "Forbidden", 404 => "Not Found", 409 => "Conflict", 413 => "Content Too Large",
        421 => "Misdirected Request", 422 => "Unprocessable Content", 429 => "Too Many Requests", 431 => "Request Header Fields Too Large",
        500 => "Internal Server Error", 502 => "Bad Gateway", 503 => "Service Unavailable", 504 => "Gateway Timeout",
        _ => "Status",
    }
}

async fn write_reply(tcp: &mut TcpStream, r: &Reply, head_only: bool) {
    let mut out = format!("HTTP/1.1 {} {}\r\n", r.status, reason(r.status));
    for (k, v) in &r.headers {
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    if !r.headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("cache-control")) {
        out.push_str("Cache-Control: no-store\r\n");
    }
    let bodyless = r.status == 204 || r.status == 304;
    if !bodyless {
        out.push_str(&format!("Content-Length: {}\r\n", r.body.len()));
    }
    // A saved web page opened in a browser runs nothing.
    out.push_str("Content-Security-Policy: sandbox\r\nConnection: close\r\n\r\n");
    let mut bytes = out.into_bytes();
    if !bodyless && !head_only {
        bytes.extend_from_slice(&r.body);
    }
    if tcp.write_all(&bytes).await.is_err() || tcp.shutdown().await.is_err() {
        return;
    }
    // What was refused may still be on its way: closing on it could take the answer back out of the program's hands.
    let mut rest = [0u8; 16 * 1024];
    let _ = tokio::time::timeout(Duration::from_millis(500), async { for _ in 0..256 { if !matches!(tcp.read(&mut rest).await, Ok(1..)) { break; } } }).await;
}

async fn answer_one(mut tcp: TcpStream, board: Arc<Mutex<Board>>, port: u16, tell: mpsc::Sender<Value>) {
    let _ = tcp.set_nodelay(true);
    let req = match read_request(&mut tcp).await {
        Ok(r) => r,
        Err(None) => return,
        Err(Some(r)) => return write_reply(&mut tcp, &r, false).await,
    };
    let (reply, wait, mut said) = match stranger(&req, port) {
        Some(who) => {
            let words = if who == "page" { "Web pages cannot call this" } else { "This answers only to 127.0.0.1 and localhost" };
            (Some(plain(403, words)), Duration::ZERO, json!({ "how": "refused", "why": who, "status": 403 }))
        }
        None => decide(&mut lock(&board), &req),
    };
    let shown = &req.body[..req.body.len().min(BODY_SHOWN)];
    said["type"] = json!("call");
    said["at"] = json!(now_ms());
    said["method"] = json!(req.method);
    said["target"] = json!(req.target);
    said["headers"] = json!(req.headers);
    said["body"] = json!(String::from_utf8_lossy(shown));
    said["bodySize"] = json!(req.body.len());
    // A view that does not keep up misses a line; the program that called never waits for it.
    let _ = tell.try_send(said);
    if !wait.is_zero() {
        tokio::time::sleep(wait).await;
    }
    if let Some(r) = reply {
        write_reply(&mut tcp, &r, req.method == "HEAD").await;
    }
}

// ---------------------------------------------------------------- the server

struct Server {
    owner: String,
    board: Arc<Mutex<Board>>,
    stop: watch::Sender<bool>,
    /// Turns true when the port is free again.
    gone: watch::Receiver<bool>,
}

static SERVERS: Mutex<Option<HashMap<String, Arc<Server>>>> = Mutex::new(None);

fn owned(owner: &str) -> Vec<Arc<Server>> {
    lock(&SERVERS).iter().flat_map(|m| m.values()).filter(|s| s.owner == owner).cloned().collect()
}

/// Ends every server an app has open. The host calls it when it stops, updates or removes the app.
pub fn stop_owned_by(owner: &str) -> usize {
    let all = owned(owner);
    for s in &all { s.stop.send_replace(true); }
    all.len()
}

/// Held by the stream that `serve` answers: dropping it ends the server.
struct Open(Arc<Server>);
impl Drop for Open {
    fn drop(&mut self) { self.0.stop.send_replace(true); }
}

async fn bind(port: u16) -> MiniResult<TcpListener> {
    let taken = || MiniError::new(ErrorCode::Conflict, format!("Another program is using 127.0.0.1:{port}.")).with_detail(json!({ "reason": "port_taken", "port": port }));
    // On a Mac this address can be taken from under a program that listens on every address. Whoever answers there keeps it.
    if port != 0 && matches!(tokio::time::timeout(Duration::from_millis(300), TcpStream::connect(("127.0.0.1", port))).await, Ok(Ok(_))) {
        return Err(taken());
    }
    TcpListener::bind(("127.0.0.1", port)).await.map_err(|e| match e.kind() {
        std::io::ErrorKind::AddrInUse | std::io::ErrorKind::PermissionDenied => taken(),
        _ => MiniError::internal(format!("The address could not be opened: {e}")),
    })
}

async fn serve(owner: String, args: &Value) -> MiniResult<CapOutput> {
    let answers = read_answers(args)?.unwrap_or_default();
    let port = match opt_u64(args, "port")? {
        None | Some(0) => 0,
        Some(p @ 1024..=65535) => p as u16,
        Some(_) => return Err(MiniError::invalid("`port` must be from 1024 to 65535")),
    };
    if owned(&owner).len() >= MAX_SERVERS {
        return Err(MiniError::new(ErrorCode::Conflict, format!("At most {MAX_SERVERS} at a time. Stop one first.")).with_detail(json!({ "reason": "too_many" })));
    }
    let listener = bind(port).await?;
    let port = listener.local_addr().map_err(|e| MiniError::internal(e.to_string()))?.port();
    let board = Arc::new(Mutex::new(Board { answers, down: opt_bool(args, "down") == Some(true), counts: HashMap::new() }));
    let (stop, mut stopped) = watch::channel(false);
    let (free, gone) = watch::channel(false);
    let (tell, calls) = mpsc::channel::<Value>(1024);
    let id = format!("ls_{:032x}", rand::random::<u128>());
    let server = Arc::new(Server { owner, board: board.clone(), stop, gone });
    lock(&SERVERS).get_or_insert_with(HashMap::new).insert(id.clone(), server.clone());
    let key = id.clone();
    tokio::spawn(async move {
        let room = Arc::new(Semaphore::new(MAX_CONNECTIONS));
        let mut open = tokio::task::JoinSet::new();
        loop {
            let next = async {
                let seat = room.clone().acquire_owned().await;
                (seat, listener.accept().await)
            };
            tokio::select! {
                _ = async { let _ = stopped.wait_for(|s| *s).await.is_ok(); } => break,
                Some(_) = open.join_next() => {}
                (seat, got) = next => match got {
                    Ok((tcp, from)) if from.ip().is_loopback() => {
                        let (board, tell) = (board.clone(), tell.clone());
                        open.spawn(async move { let _seat = seat; answer_one(tcp, board, port, tell).await });
                    }
                    Ok(_) => {}
                    // Out of file handles, or a program that hung up at once: try again, and not in a tight circle.
                    Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
                },
            }
        }
        // Calls that are being answered are cut off: stop means stop.
        open.shutdown().await;
        drop(listener);
        if let Some(m) = lock(&SERVERS).as_mut() { m.remove(&key); }
        free.send_replace(true);
    });
    let first = json!({ "type": "listening", "id": id, "port": port, "url": format!("http://127.0.0.1:{port}") });
    let out = stream::unfold((Some(first), calls, Open(server)), |(first, mut calls, open)| async move {
        if let Some(v) = first {
            return Some((v, (None, calls, open)));
        }
        match tokio::time::timeout(BEAT, calls.recv()).await {
            Ok(Some(v)) => Some((v, (None, calls, open))),
            Ok(None) => None,
            Err(_) => Some((json!({ "type": "beat" }), (None, calls, open))),
        }
    });
    Ok(CapOutput::Stream(Box::pin(out)))
}

pub struct ListenCap;

impl Capability for ListenCap {
    fn id(&self) -> &'static str {
        CAPABILITY
    }
    fn ops(&self) -> &'static [&'static str] {
        &["serve", "update", "stop"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::External
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            let owner = match (&call.actor, &call.app_id) {
                (Actor::App { app_id }, Some(app)) if app_id == app => app.clone(),
                _ => return Err(MiniError::forbidden("Only the person can do this, in the app's own window.").with_detail(json!({ "reason": "agent" }))),
            };
            if call.op == "serve" {
                return serve(owner, &call.args).await;
            }
            let id = arg_str(&call.args, "id")?;
            let server = lock(&SERVERS).as_ref().and_then(|m| m.get(id)).filter(|s| s.owner == owner).cloned();
            match call.op.as_str() {
                "update" => {
                    let server = server.ok_or_else(|| MiniError::not_found("It is not running any more."))?;
                    let answers = read_answers(&call.args)?;
                    let mut board = lock(&server.board);
                    if opt_bool(&call.args, "reset") == Some(true) {
                        board.counts.clear();
                    }
                    if let Some(answers) = answers {
                        // "Fail twice, then work" starts again when it is chosen again.
                        for a in &answers {
                            let was = board.answers.iter().find(|b| b.id == a.id);
                            if was.is_some_and(|b| (b.mood, b.times) != (a.mood, a.times)) { board.counts.remove(&a.id); }
                        }
                        board.answers = answers;
                    }
                    if let Some(down) = opt_bool(&call.args, "down") {
                        board.down = down;
                    }
                    json(json!({}))
                }
                "stop" => {
                    if let Some(server) = server {
                        server.stop.send_replace(true);
                        let mut gone = server.gone.clone();
                        let _ = tokio::time::timeout(Duration::from_secs(3), gone.wait_for(|g| *g)).await;
                    }
                    json(json!({}))
                }
                other => Err(unknown_op(CAPABILITY, other)),
            }
        })
    }
}
