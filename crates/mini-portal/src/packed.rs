//! Large JSON answers of the API leave the Portal packed (gzip). An open Board reads its whole list after every change by
//! anybody, and a list packs to about a twentieth. Mini has always said that it takes gzip, so older ones gain as well.

use crate::guest_view::is_whole_json;
use crate::http::ApiError;
use axum::body::{Body, HttpBody};
use axum::extract::Request;
use axum::http::{header, HeaderMap, HeaderValue, Method};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use mini_contract::MiniError;
use std::io::Write as _;

/// Below this an answer fits in a few network packets, so packing it saves no time.
const WORTH_PACKING: u64 = 4 * 1024;
/// From here on packing takes long enough (about 1 ms for 100 KB) to keep it off the threads that answer everybody.
const OFF_THE_ASYNC_THREADS: usize = 64 * 1024;

/// Packs what a caller reads, if they take gzip. Goes outside everything that reads or changes an answer.
pub(crate) async fn pack_large_answers(req: Request, next: Next) -> Response {
    let wanted = req.method() == Method::GET && takes_gzip(req.headers());
    let res = next.run(req).await;
    if !wanted || !worth_packing(&res) {
        return res;
    }
    packed(res).await.unwrap_or_else(|e| ApiError(e).into_response())
}

pub(crate) fn takes_gzip(headers: &HeaderMap) -> bool {
    headers.get_all(header::ACCEPT_ENCODING).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(',')).any(|one| {
        let mut parts = one.split(';').map(str::trim);
        let refused = |p: &str| p.strip_prefix("q=").is_some_and(|q| q.parse::<f32>().is_ok_and(|q| q == 0.0));
        parts.next().is_some_and(|name| name.eq_ignore_ascii_case("gzip")) && !parts.any(refused)
    })
}

/// `no-store` marks the answers that hold something secret; those stay as they are.
fn worth_packing(res: &Response) -> bool {
    is_whole_json(res)
        && res.body().size_hint().exact().is_some_and(|n| n >= WORTH_PACKING)
        && !res.headers().contains_key(header::CONTENT_ENCODING)
        && !res.headers().get(header::CACHE_CONTROL).and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains("no-store"))
}

async fn packed(res: Response) -> Result<Response, MiniError> {
    let (mut parts, body) = res.into_parts();
    let bytes = axum::body::to_bytes(body, usize::MAX).await.map_err(|e| MiniError::internal(e.to_string()))?;
    let small = if bytes.len() < OFF_THE_ASYNC_THREADS {
        gzip(&bytes)
    } else {
        let whole = bytes.clone();
        tokio::task::spawn_blocking(move || gzip(&whole)).await.unwrap_or_default()
    };
    parts.headers.append(header::VARY, HeaderValue::from_static("accept-encoding"));
    let Some(small) = small.filter(|s| s.len() < bytes.len()) else {
        return Ok(Response::from_parts(parts, Body::from(bytes)));
    };
    parts.headers.remove(header::CONTENT_LENGTH);
    parts.headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
    Ok(Response::from_parts(parts, Body::from(small)))
}

fn gzip(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut to = flate2::write::GzEncoder::new(Vec::with_capacity(bytes.len() / 8), flate2::Compression::fast());
    to.write_all(bytes).ok()?;
    to.finish().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{middleware, routing::get, Json, Router};
    use serde_json::{json, Value};
    use std::io::Read as _;

    fn rows(n: usize) -> Value {
        json!({"rows": (0..n).map(|i| json!({"id": format!("tsk_{i}"), "title": "Write the plan"})).collect::<Vec<_>>()})
    }

    /// The head of a running server's answer, in small letters, and its body as sent.
    async fn ask(path: &str, method: &str, accept: &str) -> (String, Vec<u8>) {
        let app = Router::new()
            .route("/large", get(|| async { Json(rows(4000)) }).post(|| async { Json(rows(4000)) }))
            .route("/middle", get(|| async { Json(rows(200)) }))
            .route("/small", get(|| async { Json(rows(2)) }))
            .route("/secret", get(|| async { ([(header::CACHE_CONTROL, "no-store")], Json(rows(4000))) }))
            .route("/stream", get(|| async {
                let events = futures_util::stream::iter([Ok::<_, std::io::Error>("data: 1\n\n".repeat(1000))]);
                ([(header::CONTENT_TYPE, "text/event-stream")], Body::from_stream(events))
            }))
            .layer(middleware::from_fn(pack_large_answers));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, app).await });
        let asked = format!("{method} {path} HTTP/1.1\r\nHost: portal\r\nAccept-Encoding: {accept}\r\nConnection: close\r\n\r\n");
        let answer = tokio::task::spawn_blocking(move || {
            let mut to = std::net::TcpStream::connect(address).unwrap();
            to.write_all(asked.as_bytes()).unwrap();
            let mut all = Vec::new();
            to.read_to_end(&mut all).unwrap();
            let end = all.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
            (String::from_utf8_lossy(&all[..end]).to_ascii_lowercase(), all[end + 4..].to_vec())
        }).await.unwrap();
        server.abort();
        answer
    }

    #[tokio::test]
    async fn a_large_answer_is_packed_and_reads_the_same() {
        for (path, n) in [("/large", 4000), ("/middle", 200)] {
            let (head, body) = ask(path, "GET", "gzip").await;
            assert!(head.contains("content-encoding: gzip") && head.contains("vary: accept-encoding"), "{head}");
            assert!(head.contains(&format!("content-length: {}", body.len())), "{head}");
            let mut whole = Vec::new();
            flate2::read::GzDecoder::new(&body[..]).read_to_end(&mut whole).unwrap();
            assert_eq!(serde_json::from_slice::<Value>(&whole).unwrap(), rows(n));
            assert!(body.len() * 4 < whole.len());
        }
    }

    #[tokio::test]
    async fn everything_else_leaves_as_it_was() {
        for (path, method, accept) in [
            ("/large", "GET", "identity"),
            ("/large", "GET", "br, gzip;q=0"),
            ("/large", "POST", "gzip"),
            ("/small", "GET", "gzip"),
            ("/secret", "GET", "gzip"),
            ("/stream", "GET", "gzip"),
        ] {
            let (head, body) = ask(path, method, accept).await;
            assert!(head.starts_with("http/1.1 200") && !head.contains("content-encoding"), "{method} {path} {accept}: {head}");
            assert!(std::str::from_utf8(&body).is_ok());
        }
    }
}
