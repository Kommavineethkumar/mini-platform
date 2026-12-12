use axum::extract::Path as AxPath;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct Pkg {
    pub version: String,
    pub manifest: Value,
    pub bytes: Vec<u8>,
}

#[derive(Default)]
pub struct PortalState {
    pub packages: Mutex<Vec<Pkg>>,
    pub policy: Mutex<Value>,
}

fn semver_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let p = |s: &str| s.split('.').map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    p(a).cmp(&p(b))
}

pub async fn fake_portal(state: Arc<PortalState>) -> (String, tokio::sync::oneshot::Sender<()>) {
    let me = json!({
        "user": {"id": "u1", "email": "ada@acme.test", "name": "Ada"},
        "orgs": [{"id": "org_1", "name": "Acme", "role": "member", "workspaces": [{"id": "ws_e", "name": "Engineering", "role": "member", "projects": []}]}]
    });
    let (s_pol, s_cat, s_dl) = (state.clone(), state.clone(), state.clone());
    let app = Router::new()
        .route("/portal/v1/auth/login", axum::routing::post(|Json(b): Json<Value>| async move { Json(json!({"token": "ptok", "user": {"id": "u1", "email": b["email"], "name": "Ada"}, "device": {"id": "dev_1"}})) }))
        .route("/portal/v1/me", get(move || { let me = me.clone(); async move { Json(me) } }))
        .route("/portal/v1/orgs/{org}/policy", get(move |AxPath(_o): AxPath<String>| { let s = s_pol.clone(); async move { Json(json!({"orgId": "org_1", "policies": s.policy.lock().unwrap().clone()})) } }))
        .route("/portal/v1/orgs/{org}/skills", get(|AxPath(_o): AxPath<String>| async { Json(json!({"skills": []})) }))
        .route("/portal/v1/orgs/{org}/templates/effective", get(|AxPath(_o): AxPath<String>| async { Json(json!({"items": []})) }))
        // Like a real portal, the catalogue lists the newest version of each package.
        .route("/portal/v1/catalog", get(move || { let s = s_cat.clone(); async move {
            let pkgs = s.packages.lock().unwrap();
            let newest = pkgs.iter().max_by(|a, b| semver_cmp(&a.version, &b.version));
            Json(Value::Array(newest.into_iter().map(|p| json!({
                "packageId": p.manifest["id"], "version": p.version, "name": p.manifest["name"], "description": "A board.", "category": "productivity",
                "scope": {"kind": "org", "id": "org_1"}, "availability": "available",
                "sha256": hex::encode(Sha256::digest(&p.bytes)), "manifest": p.manifest,
            })).collect()))
        }}))
        .route("/portal/v1/packages/{id}/versions/{v}/download", get(move |AxPath((_id, v)): AxPath<(String, String)>| { let s = s_dl.clone(); async move {
            let pkgs = s.packages.lock().unwrap();
            match pkgs.iter().find(|p| p.version == v) {
                Some(p) => ([("content-type", "application/zip")], p.bytes.clone()).into_response(),
                None => StatusCode::NOT_FOUND.into_response(),
            }
        }}));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move { axum::serve(listener, app).with_graceful_shutdown(async { let _ = rx.await; }).await.unwrap() });
    (format!("http://{addr}"), tx)
}
