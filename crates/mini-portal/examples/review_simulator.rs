//! The review provider simulator (Prompt 39) served over HTTP, so a running portal can read linked reviews from it with
//! `MINI_PORTAL_REVIEW_SIMULATOR=<the printed URL>`. It wraps the same in-process [`ReviewSimulator`] the tests use.
//!
//! ```sh
//! cargo run -p mini-portal --example review_simulator -- --listen 127.0.0.1:7431 --items items.json
//! ```
//!
//! * `GET /scopes/{scope}/items/{kind}/{number}`: the item (`200`), `404`, `403` (mode `forbidden`) or `503` (mode `down`).
//!   `{scope}` may hold slashes (`acme/widgets`). This is the only route the portal calls.
//! * `PUT /scopes/{scope}/items/{kind}/{number}` with an item as the body: puts or replaces it (local development).
//! * `PUT /mode` with `{"mode": "up" | "down" | "forbidden"}`: how every later read answers.
//!
//! `--items` is a JSON array of `{"scope": "acme/widgets", "item": {...}}`. It listens on loopback only.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, put};
use axum::{Json, Router};
use mini_portal::service::external_review::{Fetch, ReviewProvider, ReviewSimulator, SimMode};
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::sync::Arc;

type Sim = Arc<ReviewSimulator>;
type Answer = (StatusCode, Json<Value>);

/// `acme/widgets/items/pull_request/42` → (`acme/widgets`, `pull_request`, 42).
fn split(rest: &str) -> Option<(String, String, i64)> {
    let mut parts = rest.rsplitn(3, '/');
    let number = parts.next()?.parse().ok()?;
    let kind = parts.next()?.to_string();
    let scope = parts.next()?.strip_suffix("/items")?.to_string();
    (!scope.is_empty()).then_some((scope, kind, number))
}

fn error(status: StatusCode, message: &str) -> Answer {
    (status, Json(json!({"error": message})))
}

async fn read(State(sim): State<Sim>, Path(rest): Path<String>) -> Answer {
    let Some((scope, kind, number)) = split(&rest) else { return error(StatusCode::NOT_FOUND, "No such route.") };
    match sim.fetch(&scope, &kind, number) {
        Fetch::Item(m) => (
            StatusCode::OK,
            Json(json!({"kind": m.kind, "number": m.number, "title": m.title, "url": m.url, "state": m.state,
                        "author": m.author, "updatedAt": m.updated_at})),
        ),
        Fetch::NotFound => error(StatusCode::NOT_FOUND, "No such item."),
        Fetch::Forbidden => error(StatusCode::FORBIDDEN, "Access withdrawn."),
        Fetch::Unavailable(why) => error(StatusCode::SERVICE_UNAVAILABLE, &why),
    }
}

async fn write(State(sim): State<Sim>, Path(rest): Path<String>, Json(item): Json<Value>) -> Answer {
    let Some((scope, kind, number)) = split(&rest) else { return error(StatusCode::NOT_FOUND, "No such route.") };
    if item["kind"].as_str() != Some(kind.as_str()) || item["number"].as_i64() != Some(number) {
        return error(StatusCode::BAD_REQUEST, "The item's kind and number must match the address.");
    }
    sim.put(&scope, item);
    (StatusCode::OK, Json(json!({"ok": true})))
}

async fn mode(State(sim): State<Sim>, Json(body): Json<Value>) -> Answer {
    let mode = match body["mode"].as_str() {
        Some("up") => SimMode::Up,
        Some("down") => SimMode::Down,
        Some("forbidden") => SimMode::Forbidden,
        _ => return error(StatusCode::BAD_REQUEST, "mode is up, down or forbidden."),
    };
    sim.set_mode(mode);
    (StatusCode::OK, Json(json!({"ok": true})))
}

fn main() -> anyhow::Result<()> {
    let (mut listen, mut items): (SocketAddr, Option<String>) = ("127.0.0.1:0".parse()?, None);
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--listen" => listen = args.next().ok_or_else(|| anyhow::anyhow!("--listen needs an address"))?.parse()?,
            "--items" => items = Some(args.next().ok_or_else(|| anyhow::anyhow!("--items needs a file"))?),
            other => anyhow::bail!("unknown argument {other}; use --listen <addr> and --items <file>"),
        }
    }
    anyhow::ensure!(listen.ip().is_loopback(), "the simulator listens on loopback only, not {listen}");
    let sim: Sim = Arc::new(ReviewSimulator::new());
    if let Some(path) = items {
        let list: Vec<Value> = serde_json::from_slice(&std::fs::read(&path)?)?;
        for entry in list {
            let scope = entry["scope"].as_str().ok_or_else(|| anyhow::anyhow!("each entry needs a scope"))?;
            sim.put(scope, entry["item"].clone());
        }
    }
    let app = Router::new()
        .route("/scopes/{*rest}", get(read).put(write))
        .route("/mode", put(mode))
        .with_state(sim);
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    rt.block_on(async {
        let listener = tokio::net::TcpListener::bind(listen).await?;
        println!("Review simulator running at http://{}", listener.local_addr()?);
        axum::serve(listener, app).await?;
        Ok(())
    })
}
