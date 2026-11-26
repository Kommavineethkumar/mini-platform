//! HTTP routes (`/portal/v1`, docs/PORTAL_API.md). Handlers parse input, then call the service
//! layer inside one store transaction; permission checks live in `perm::can`.

use crate::appconfig::{self, Level};
use crate::boardtpl;
use crate::events;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::ratelimit::{Class, RateLimiter, RateLimits};
use crate::scan;
use crate::service::{self, admin, orgs, packages, people, rollouts, Caller, DeviceIn};
use crate::store::Store;
use crate::tasks::{self, ScopeRef};
use axum::body::Body;
use axum::extract::{
    ConnectInfo, DefaultBodyLimit, FromRequest, FromRequestParts, Multipart, Path, Query, Request,
};
use axum::http::{header, request::Parts, HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::Digest;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::cors::{AllowOrigin, CorsLayer};

/// Shared server state.
#[derive(Clone)]
pub struct PortalState {
    pub store: Store,
    pub blobs: PathBuf,
    pub public_url: Option<String>,
    /// Anyone may register and create orgs. Off with `--closed` or `MINI_PORTAL_CLOSED=1`.
    pub self_serve: bool,
    pub(crate) inner: Arc<Inner>,
}

pub(crate) struct Inner {
    pub gateway_admission: crate::gateway_proxy::Admission,
    /// PHC hash used to keep login timing uniform for unknown emails.
    pub dummy_hash: std::sync::OnceLock<String>,
    /// Brute-force brake for login, register and invite preview.
    pub limiter: RateLimiter,
    /// In-memory real-time remote relay hub (`/portal/v1/relay/*`, `/remote/*`).
    pub relay: crate::relay::RelayHub,
    /// Mail between orgs and portals (docs/design/company-and-federation.md § 3).
    pub federation: crate::federation::Federation,
    /// Where linked external reviews are read from (Prompt 39): a local simulator or nothing.
    pub review_provider: std::sync::RwLock<Option<Arc<dyn crate::service::external_review::ReviewProvider>>>,
    /// The organisation knowledge repositories: one sync job per organisation at a time.
    pub knowledge: Arc<crate::knowledge::jobs::Jobs>,
}

impl PortalState {
    /// Replaces the rate limits of the unauthenticated endpoints (and resets their counters). Tests use
    /// this for small, fast limits; operators use `MINI_PORTAL_RATE_LIMIT=off` / `MINI_PORTAL_TRUST_PROXY=1`.
    pub fn set_rate_limits(&self, limits: RateLimits) {
        self.inner.limiter.set_limits(limits);
    }

    /// The portal's default for whether colleagues see and assign each other's bots (`service::bots::shared`), for every org
    /// that has not chosen. Set at start from `PortalConfig::shared_bots` or `MINI_PORTAL_SHARED_BOTS`; tests flip it here.
    pub async fn set_shared_bots_default(&self, on: bool) -> mini_contract::MiniResult<()> {
        self.store.write(move |tx| tx.put_portal_setting(crate::service::bots::SHARED_BOTS_DEFAULT, if on { "1" } else { "0" })).await
    }

    /// The provider linked external reviews are read from (Prompt 39). `MINI_PORTAL_REVIEW_SIMULATOR` sets a loopback
    /// simulator at start; tests put an in-process [`crate::service::external_review::ReviewSimulator`] here.
    pub fn set_review_provider(&self, p: Option<Arc<dyn crate::service::external_review::ReviewProvider>>) {
        *self.inner.review_provider.write().unwrap_or_else(|e| e.into_inner()) = p;
    }

    pub fn review_provider(&self) -> Option<Arc<dyn crate::service::external_review::ReviewProvider>> {
        self.inner.review_provider.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Federation's settings, keys, peer cache and outbox wake-up.
    pub fn federation(&self) -> &crate::federation::Federation {
        &self.inner.federation
    }

    /// Observations behind `GET /admin/health`.
    pub fn health(&self) -> &std::sync::Arc<crate::health::HealthBoard> {
        self.store.health()
    }

    /// The real-time event hub (`GET /orgs/{org}/events`).
    pub fn events(&self) -> &std::sync::Arc<events::EventHub> {
        self.store.events()
    }

    pub fn new(store: Store, blobs: PathBuf, public_url: Option<String>, self_serve: bool) -> Self {
        // The knowledge folder sits next to the blob folder in the data folder.
        let knowledge_root = blobs.parent().map_or_else(|| blobs.join("knowledge"), |data| data.join("knowledge"));
        let inner = Inner {
            dummy_hash: Default::default(),
            limiter: Default::default(),
            relay: Default::default(),
            federation: Default::default(),
            gateway_admission: Default::default(),
            review_provider: Default::default(),
            knowledge: Arc::new(crate::knowledge::jobs::Jobs::new(knowledge_root)),
        };
        Self {
            store,
            blobs,
            public_url,
            self_serve,
            inner: Arc::new(inner),
        }
    }
}

// ---------------------------------------------------------------- errors and extractors

pub struct ApiError(pub MiniError);

impl From<MiniError> for ApiError {
    fn from(e: MiniError) -> Self {
        ApiError(e)
    }
}

fn too_large_response(message: impl Into<String>, detail: Option<Value>) -> Response {
    let body = json!({"error": {"code": "too_large", "message": message.into(), "detail": detail}});
    (StatusCode::PAYLOAD_TOO_LARGE, Json(body)).into_response()
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        if service::project_transfer::is_too_large(&self.0)
            || collab::is_too_large(&self.0)
            || messages::is_too_large(&self.0)
        {
            return too_large_response(self.0.message, self.0.detail);
        }
        let status = StatusCode::from_u16(self.0.code.http_status())
            .unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        if status.is_server_error() {
            tracing::error!(code = ?self.0.code, message = %self.0.message, "portal request failed");
        }
        let wait_ms = self.0.detail.as_ref().and_then(|d| d["retryAfterMs"].as_i64()).filter(|_| self.0.code == ErrorCode::RateLimited);
        let mut res = (status, Json(self.0.to_body())).into_response();
        if let Some(v) = wait_ms.and_then(|ms| axum::http::HeaderValue::from_str(&((ms + 999) / 1000).max(1).to_string()).ok()) {
            res.headers_mut().insert(axum::http::header::RETRY_AFTER, v);
        }
        res
    }
}

type ApiResult<T = Json<Value>> = Result<T, ApiError>;

/// JSON body with contract-style errors.
pub struct JsonIn<T>(pub T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequest<S> for JsonIn<T> {
    type Rejection = Response;
    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        match Json::<T>::from_request(req, state).await {
            Ok(Json(v)) => Ok(JsonIn(v)),
            Err(e) if e.status() == StatusCode::PAYLOAD_TOO_LARGE => Err(too_large_response(
                e.body_text(),
                Some(json!({"code": "body_too_large"})),
            )),
            Err(e) => Err(ApiError(MiniError::invalid(e.body_text())).into_response()),
        }
    }
}

/// Query string with contract-style errors.
pub struct Q<T>(pub T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequestParts<S> for Q<T> {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        match Query::<T>::from_request_parts(parts, state).await {
            Ok(Query(v)) => Ok(Q(v)),
            Err(e) => Err(ApiError(MiniError::invalid(e.body_text()))),
        }
    }
}

/// The authenticated caller (`Authorization: Bearer <token>`). A token bound to a device that is
/// still `pending` is refused with `403 device_pending`; only [`AuthAllowPending`] lets it through.
pub struct Auth(pub Caller);

/// Like [`Auth`] but also accepts tokens of pending devices. Only for `GET /me`, `GET /me/devices`
/// and `POST /auth/logout`: what a device needs to show "waiting for approval" and to sign out.
pub struct AuthAllowPending(pub Caller);

/// The raw token of an `Authorization: Bearer …` header.
pub(crate) fn bearer_token(headers: &HeaderMap) -> Option<String> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| {
            v.strip_prefix("Bearer ")
                .or_else(|| v.strip_prefix("bearer "))
        })
        .map(|s| s.trim().to_string())
}

/// The caller when a token is sent, `None` when the request is anonymous. A token that is sent but no longer
/// good is still an error: a stale client should be told to sign in again.
pub struct MaybeAuth(pub Option<Caller>);

impl FromRequestParts<PortalState> for MaybeAuth {
    type Rejection = ApiError;
    async fn from_request_parts(
        parts: &mut Parts,
        state: &PortalState,
    ) -> Result<Self, Self::Rejection> {
        if !parts.headers.contains_key(header::AUTHORIZATION) {
            return Ok(MaybeAuth(None));
        }
        let caller = authenticate_parts(parts, state).await?;
        if caller.device_pending() {
            return Err(ApiError(caller.pending_error()));
        }
        Ok(MaybeAuth(Some(caller)))
    }
}

async fn authenticate_parts(parts: &Parts, state: &PortalState) -> Result<Caller, ApiError> {
    let raw = bearer_token(&parts.headers)
        .ok_or_else(|| MiniError::new(ErrorCode::Unauthenticated, "Sign in to continue."))?;
    let (caller, _) = state.store.authenticate_cached(&raw).await?;
    Ok(caller)
}

impl FromRequestParts<PortalState> for Auth {
    type Rejection = ApiError;
    async fn from_request_parts(
        parts: &mut Parts,
        state: &PortalState,
    ) -> Result<Self, Self::Rejection> {
        let caller = authenticate_parts(parts, state).await?;
        if caller.device_pending() {
            return Err(ApiError(caller.pending_error()));
        }
        Ok(Auth(caller))
    }
}

impl FromRequestParts<PortalState> for AuthAllowPending {
    type Rejection = ApiError;
    async fn from_request_parts(
        parts: &mut Parts,
        state: &PortalState,
    ) -> Result<Self, Self::Rejection> {
        Ok(AuthAllowPending(authenticate_parts(parts, state).await?))
    }
}

pub(crate) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> MiniResult<T> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| MiniError::internal(format!("worker failed: {e}")))
}

fn argon2_semaphore() -> &'static tokio::sync::Semaphore {
    static SEM: std::sync::OnceLock<tokio::sync::Semaphore> = std::sync::OnceLock::new();
    SEM.get_or_init(|| {
        let permits = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .clamp(2, 8);
        tokio::sync::Semaphore::new(permits)
    })
}

pub(crate) async fn hash_password(password: String) -> MiniResult<String> {
    if password.chars().count() < 8 || password.len() > 256 {
        return Err(MiniError::invalid(
            "Password must be at least 8 characters.",
        ));
    }
    let _permit = argon2_semaphore()
        .acquire()
        .await
        .map_err(|_| MiniError::internal("password worker unavailable"))?;
    blocking(move || {
        use argon2::PasswordHasher;
        argon2::Argon2::default()
            .hash_password(password.as_bytes())
            .map(|h| h.to_string())
            .map_err(|e| MiniError::internal(format!("password hashing failed: {e}")))
    })
    .await?
}

async fn verify_password(password: String, hash: String) -> MiniResult<bool> {
    let _permit = argon2_semaphore()
        .acquire()
        .await
        .map_err(|_| MiniError::internal("password worker unavailable"))?;
    blocking(move || {
        use argon2::PasswordVerifier;
        argon2::Argon2::default()
            .verify_password(password.as_bytes(), hash.as_str())
            .is_ok()
    })
    .await
}

// ---------------------------------------------------------------- router

pub fn router(state: PortalState) -> Router {
    let public_origin = state.public_url.as_deref().and_then(|u| {
        u.split('/')
            .take(3)
            .collect::<Vec<_>>()
            .join("/")
            .parse::<HeaderValue>()
            .ok()
    });
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |origin: &HeaderValue, parts: &Parts| {
            let path = parts.uri.path();
            if path.starts_with("/remote/") || path.starts_with("/portal/v1/relay/") {
                return true;
            }
            let o = origin.as_bytes();
            let local = [
                &b"http://127.0.0.1"[..],
                b"http://localhost",
                b"https://127.0.0.1",
                b"https://localhost",
            ]
            .iter()
            .any(|p| o == *p || (o.starts_with(p) && o.get(p.len()) == Some(&b':')));
            local || public_origin.as_ref().map(|p| p == origin).unwrap_or(false)
        }))
        .allow_methods([
            Method::GET,
            Method::HEAD,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::ACCEPT,
            HeaderName::from_static("x-api-key"),
            HeaderName::from_static("anthropic-version"),
            HeaderName::from_static("anthropic-beta"),
            HeaderName::from_static("x-mini-workspace"),
            HeaderName::from_static("x-mini-provider-kind"),
            HeaderName::from_static("last-event-id"),
            HeaderName::from_static("x-relay-host-secret"),
        ]);

    let api = Router::new()
        .route("/health", get(health))
        .route("/ready", get(ready))
        .route(
            "/auth/register",
            post(register).route_layer(middleware::from_fn_with_state(
                (state.clone(), Class::Register),
                rate_limit,
            )),
        )
        .route(
            "/auth/login",
            post(login).route_layer(middleware::from_fn_with_state(
                (state.clone(), Class::Login),
                rate_limit,
            )),
        )
        .route(
            "/auth/verify-password",
            post(verify_password_route).route_layer(middleware::from_fn_with_state(
                (state.clone(), Class::Login),
                rate_limit,
            )),
        )
        .route("/auth/logout", post(logout))
        .route(
            "/auth/oidc/{org}/start",
            post(oidc_start).route_layer(middleware::from_fn_with_state(
                (state.clone(), Class::Login),
                rate_limit,
            )),
        )
        .route(
            "/auth/oidc/{org}/exchange",
            post(oidc_exchange).route_layer(middleware::from_fn_with_state(
                (state.clone(), Class::Login),
                rate_limit,
            )),
        )
        .route("/me", get(me))
        .route("/me/devices", get(me_devices))
        .route("/me/access-notices", get(my_access_notices))
        .route("/orgs", get(list_orgs).post(create_org))
        .route("/orgs/{org}", get(get_org).patch(patch_org))
        .route("/orgs/{org}/members", get(list_members))
        .route("/orgs/{org}/people", get(list_people))
        .route("/orgs/{org}/network", get(get_network))
        .route(
            "/orgs/{org}/members/{user}",
            axum::routing::patch(patch_member).delete(delete_member),
        )
        .route("/orgs/{org}/members/{user}/offboard", post(offboard_member))
        .route("/orgs/{org}/invites", get(list_invites).post(create_invite))
        .route(
            "/orgs/{org}/invites/{id}",
            axum::routing::delete(revoke_invite),
        )
        .route("/invites/accept", post(accept_invite))
        .route(
            "/invites/{token}/preview",
            get(preview_invite).route_layer(middleware::from_fn_with_state(
                (state.clone(), Class::InvitePreview),
                rate_limit,
            )),
        )
        .route(
            "/orgs/{org}/workspaces",
            get(list_workspaces).post(create_workspace),
        )
        .route(
            "/workspaces/{ws}",
            get(get_workspace)
                .patch(patch_workspace)
                .delete(delete_workspace),
        )
        .route(
            "/workspaces/{ws}/members",
            get(ws_members).put(put_ws_members).post(add_ws_member),
        )
        .route(
            "/workspaces/{ws}/members/{user}",
            axum::routing::delete(remove_ws_member),
        )
        .route(
            "/workspaces/{ws}/projects",
            get(list_projects).post(create_project),
        )
        .route(
            "/workspaces/{ws}/projects/summary",
            get(workspace_project_summaries),
        )
        .route(
            "/workspaces/{ws}/milestones",
            get(list_workspace_milestones).post(create_workspace_milestone),
        )
        .route(
            "/projects/{p}",
            get(get_project).patch(patch_project).delete(delete_project),
        )
        .route("/projects/{p}/summary", get(project_summary))
        .route("/projects/{p}/export", get(preview_project_export).post(export_project))
        .route(
            "/workspaces/{ws}/project-imports",
            post(import_project)
                .layer(DefaultBodyLimit::max(service::project_transfer::MAX_IMPORT_BODY_BYTES)),
        )
        .route("/projects/{p}/search", get(project_search))
        .route(
            "/projects/{p}/milestones",
            get(list_project_milestones).post(create_project_milestone),
        )
        .route(
            "/milestones/{id}",
            axum::routing::patch(patch_milestone).delete(delete_milestone),
        )
        .route(
            "/projects/{p}/updates",
            get(list_project_updates).post(create_project_update),
        )
        .route(
            "/orgs/{org}/portfolios",
            get(list_portfolios).post(create_portfolio),
        )
        .route("/portfolios/{id}", get(read_portfolio))
        .route("/portfolios/{id}/reviews", axum::routing::post(review_portfolio))
        .route("/portfolios/{id}/shares", axum::routing::post(share_portfolio_item))
        .route(
            "/portfolios/{id}/shares/{share}",
            axum::routing::delete(withdraw_portfolio_share),
        )
        .route(
            "/portfolios/{id}/dependencies",
            axum::routing::post(add_portfolio_dependency),
        )
        .route(
            "/project-updates/{id}",
            axum::routing::delete(delete_project_update),
        )
        .route(
            "/projects/{p}/members",
            get(project_members).put(put_project_members).post(add_project_member),
        )
        .route(
            "/projects/{p}/members/{user}",
            axum::routing::delete(remove_project_member),
        )
        .route("/projects/{p}/access", get(project_access))
        .route("/projects/{p}/access/preview", post(preview_project_access))
        .route("/projects/{p}/access/apply", post(apply_project_access))
        .route(
            "/packages",
            post(upload_package)
                .layer(DefaultBodyLimit::max(scan::MAX_PACKAGE_BYTES + 1024 * 1024)),
        )
        .route("/packages/{id}", get(get_package))
        .route("/packages/{id}/versions", get(list_versions))
        .route("/packages/{id}/versions/{v}/download", get(download))
        .route(
            "/packages/{id}/versions/{v}/listings",
            post(request_listing),
        )
        .route("/catalog", get(catalog))
        .route("/catalog/bundle", get(catalog_bundle_status))
        .route("/listings/pending", get(pending_listings))
        .route("/listings/{id}/decide", post(decide_listing))
        .route("/listings/{id}/withdraw", post(withdraw_listing))
        .route("/orgs/{org}/listings", get(org_listings))
        .route("/orgs/{org}/rollouts", get(list_rollouts).post(create_rollout))
        .route("/rollouts/{id}", get(get_rollout))
        .route("/rollouts/{id}/checks", post(report_rollout_check))
        .route("/rollouts/{id}/{action}", post(change_rollout_stage))
        .route(
            "/orgs/{org}/templates",
            get(list_templates).post(create_template),
        )
        .route("/orgs/{org}/templates/effective", get(effective_template))
        .route(
            "/templates/{id}",
            put(update_template).delete(delete_template),
        )
        .route("/orgs/{org}/policy", get(effective_policy))
        .route("/orgs/{org}/kits", get(list_kits).post(publish_kit))
        .route("/orgs/{org}/kits/{name}", get(get_kit).delete(retract_kit))
        .route("/orgs/{org}/kits/{name}/versions", get(kit_versions))
        .route("/orgs/{org}/joint-runs", get(list_joint_runs).post(propose_joint_run))
        .route("/orgs/{org}/joint-runs/{id}", get(get_joint_run))
        .route("/orgs/{org}/joint-runs/{id}/approve", post(approve_joint_run))
        .route("/orgs/{org}/joint-runs/{id}/decline", post(decline_joint_run))
        .route("/orgs/{org}/joint-runs/{id}/cancel", post(cancel_joint_run))
        .route("/orgs/{org}/joint-runs/{id}/attempts", post(attempt_joint_run))
        .route("/orgs/{org}/joint-runs/{id}/reconcile", post(reconcile_joint_run))
        .route("/orgs/{org}/skills", get(list_skills).post(publish_skill))
        .route("/workspaces/{ws}/skills", get(list_workspace_skills).post(publish_workspace_skill))
        .route("/workspaces/{ws}/skills/{name}", get(get_workspace_skill).delete(retract_workspace_skill))
        .route("/workspaces/{ws}/skills/{name}/versions", get(workspace_skill_versions))
        .route("/projects/{p}/skills", get(list_project_skills).post(publish_project_skill))
        .route("/projects/{p}/skills/{name}", get(get_project_skill).delete(retract_project_skill))
        .route("/projects/{p}/skills/{name}/versions", get(project_skill_versions))
        .route(
            "/orgs/{org}/skills/{name}",
            get(get_skill).delete(retract_skill),
        )
        .route("/orgs/{org}/skills/{name}/versions", get(skill_versions))
        .route("/orgs/{org}/gateway", get(get_gateway).put(put_gateway))
        .route("/orgs/{org}/gateway/meter", post(meter_gateway))
        .route("/orgs/{org}/gateway/requests", get(gateway_requests))
        .route("/orgs/{org}/gateway/reconcile", post(gateway_reconcile))
        .route("/orgs/{org}/gateway/v1/messages", post(gateway_messages).layer(gateway_body_limit()).route_layer(middleware::from_fn(x_api_key_as_bearer)))
        .route(
            "/orgs/{org}/gateway/v1/chat/completions",
            post(gateway_chat_completions).layer(gateway_body_limit()).route_layer(middleware::from_fn(x_api_key_as_bearer)),
        )
        .route("/orgs/{org}/bots", get(list_bots).post(create_bot))
        .route("/orgs/{org}/bots/members", get(list_bot_members).put(register_bot_member).delete(unregister_bot_member))
        .route("/orgs/{org}/work", get(org_work))
        .route("/orgs/{org}/bots/{bot}", axum::routing::patch(patch_bot).delete(delete_bot))
        .route("/orgs/{org}/access", get(get_access).put(put_access))
        .route("/orgs/{org}/policies", get(list_policies))
        .route("/orgs/{org}/policies/{area}", put(put_policy))
        .route("/orgs/{org}/policies/{area}/publish", post(publish_policy))
        .route("/orgs/{org}/policies/{area}/previews", post(create_policy_preview))
        .route("/orgs/{org}/policies/{area}/previews/{id}", get(get_policy_preview))
        .route("/orgs/{org}/policies/{area}/previews/{id}/publish", post(publish_policy_previewed))
        .route("/orgs/{org}/audit", get(audit))
        .route("/orgs/{org}/audit.csv", get(audit_csv))
        .route("/orgs/{org}/sso", get(get_sso).put(put_sso))
        .route("/orgs/{org}/idp/mappings", get(get_idp_mappings).put(put_idp_mappings))
        .route("/orgs/{org}/idp/grants", get(get_idp_grants))
        .route("/orgs/{org}/idp/groups/{group}", axum::routing::put(idp_reconcile_group))
        .route("/orgs/{org}/idp/preview", post(idp_preview))
        .route("/orgs/{org}/idp/apply", post(idp_apply))
        .route("/orgs/{org}/webhooks", get(list_webhooks).post(create_webhook))
        .route("/orgs/{org}/webhooks/{id}", patch(patch_webhook).delete(delete_webhook))
        .route("/orgs/{org}/webhooks/{id}/deliveries", get(webhook_deliveries))
        .route("/orgs/{org}/webhooks/{id}/test", post(test_webhook))
        .route("/orgs/{org}/access-reviews", get(list_access_reviews).post(create_access_review))
        .route("/access-reviews/{id}", get(get_access_review))
        .route("/access-reviews/{id}/items/{user}/decide", post(decide_access_review))
        .route("/access-reviews/{id}/close", post(close_access_review))
        .route("/orgs/{org}/devices", get(org_devices))
        .route("/orgs/{org}/devices/{id}/approve", post(approve_device))
        .route("/orgs/{org}/devices/{id}/revoke", post(revoke_device))
        .route(
            "/orgs/{org}/agent-requests",
            get(list_agent_requests).post(create_agent_request),
        )
        .route("/agent-requests/{id}", get(get_agent_request))
        .route("/agent-requests/{id}/decide", post(decide_agent_request))
        .route("/orgs/{org}/overview", get(overview))
        .route("/orgs/{org}/events", get(org_events))
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}",
            get(collab_load).delete(collab_delete),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/ops",
            post(collab_ops).layer(DefaultBodyLimit::max(4 * 1024 * 1024)),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/presence",
            post(collab_presence),
        )
        .route("/orgs/{org}/conversations", get(list_conversations).post(create_conversation))
        .route("/orgs/{org}/conversations/{id}", get(get_conversation))
        .route("/orgs/{org}/conversations/{id}/messages", get(conversation_messages).post(send_message))
        .route("/orgs/{org}/conversations/{id}/read", post(read_conversation))
        .route("/orgs/{org}/conversations/{id}/members", post(conversation_members_change))
        .route("/orgs/{org}/mailbox", get(mailbox))
        .route(
            "/orgs/{org}/snapshots",
            get(list_snapshots)
                .post(create_snapshot)
                .layer(DefaultBodyLimit::max(4 * 1024 * 1024)),
        )
        .route(
            "/orgs/{org}/snapshots/{id}",
            axum::routing::delete(revoke_snapshot),
        )
        .route("/orgs/{org}/snapshots/{id}/pin", post(pin_snapshot))
        .route("/snapshots/{token}", get(open_snapshot))
        .route("/orgs/{org}/handoffs", get(list_handoffs).post(offer_handoff))
        .route("/orgs/{org}/handoffs/{id}", get(get_handoff))
        .route("/orgs/{org}/handoffs/{id}/accept", post(accept_handoff))
        .route("/orgs/{org}/handoffs/{id}/decline", post(decline_handoff))
        .route("/orgs/{org}/handoffs/{id}/withdraw", post(withdraw_handoff))
        // Decision records (`service::decisions`): versions live beside a task labelled "Decision".
        .route("/tasks/{id}/decision", get(get_decision))
        .route("/tasks/{id}/decision/versions", post(suggest_decision))
        .route("/tasks/{id}/decision/versions/{n}/{verdict}", post(decide_decision))
        .route("/tasks/{id}/decision/reviews", post(record_decision_review))
        .route("/tasks/{id}/decisions", get(task_decisions))
        .route("/orgs/{org}/snapshots/{id}/decisions", get(snapshot_decisions))
        .route("/workspaces/{ws}/work-orders", get(list_work_orders).post(create_work_order))
        .route("/work-orders/{id}", get(get_work_order))
        .route("/work-orders/{id}/{step}", post(step_work_order))
        .route("/work-orders/{id}/releases", get(list_boundary_releases).post(propose_boundary_release))
        .route("/boundary-releases/{id}", get(get_boundary_release))
        .route("/boundary-releases/{id}/{step}", post(step_boundary_release))
        .route("/work-orders/{id}/evidence-grants", get(list_evidence_grants).post(create_evidence_grant))
        .route("/work-orders/{id}/evidence-grants/preview", post(preview_evidence_grant))
        .route("/evidence-grants/{id}", get(get_evidence_grant))
        .route("/evidence-grants/{id}/read", post(read_evidence_grant))
        .route("/evidence-grants/{id}/revoke", post(revoke_evidence_grant))
        .route("/work-orders/{id}/deliverable", get(get_deliverable))
        .route("/work-orders/{id}/deliverable/{step}", post(step_deliverable))
        .route("/workspaces/{ws}/board", get(ws_board).put(put_ws_board))
        .route("/workspaces/{ws}/tasks", post(create_ws_task))
        .route(
            "/projects/{p}/board",
            get(project_board).put(put_project_board),
        )
        .route("/projects/{p}/tasks", post(create_project_task))
        .route("/orgs/{org}/tasks", get(org_tasks))
        .route(
            "/tasks/{id}",
            get(get_task).patch(patch_task).delete(delete_task),
        )
        .route("/tasks/{id}/move", post(move_task))
        .route("/tasks/{id}/work", get(get_task_work).post(post_task_work))
        .route("/tasks/{id}/work/renew", post(renew_task_work))
        .route("/orgs/{org}/control-room", get(control_room))
        .route("/tasks/{id}/control", get(get_task_control))
        .route("/tasks/{id}/control/pause", post(pause_task_dispatch))
        .route("/tasks/{id}/control/resume", post(resume_task_dispatch))
        .route("/tasks/{id}/request-approval", post(request_task_approval))
        .route("/tasks/{id}/approve", post(decide_task_approval))
        .route("/tasks/{id}/reject", post(reject_task_approval))
        .route("/tasks/{id}/dependencies", post(add_task_dependency))
        .route(
            "/tasks/{id}/dependencies/{dep_id}",
            axum::routing::delete(remove_task_dependency),
        )
        .route(
            "/tasks/{id}/comments",
            get(list_task_comments).post(add_task_comment),
        )
        .route("/tasks/{id}/comments/{comment}/reactions", post(task_reaction))
        .route("/orgs/{org}/notifications", get(org_notifications))
        .route("/orgs/{org}/notifications/{id}/read", post(read_notification))
        .route("/orgs/{org}/apps", get(list_org_apps))
        .route(
            "/orgs/{org}/apps/{app}/config",
            get(get_app_config).put(put_org_app_config),
        )
        .route(
            "/workspaces/{ws}/apps/{app}/config",
            get(get_ws_app_config).put(put_ws_app_config),
        )
        .route(
            "/projects/{p}/apps/{app}/config",
            get(get_project_app_config).put(put_project_app_config),
        )
        .route(
            "/orgs/{org}/board-templates",
            get(list_board_templates).post(save_board_template),
        )
        .route(
            "/orgs/{org}/board-templates/{id}",
            axum::routing::delete(delete_board_template),
        )
        .route(
            "/orgs/{org}/board-templates/{id}/apply",
            post(apply_board_template),
        )
        .route("/admin/orgs", get(admin_orgs))
        .route("/admin/stats", get(admin_stats))
        .route("/admin/health", get(admin_health))
        .route("/admin/health/policy", put(admin_health_policy))
        .route("/admin/health/export", get(admin_health_export))
        .route(
            "/admin/packages/{id}/versions/{v}/block",
            post(admin_block_version),
        )
        .route(
            "/admin/packages/{id}/versions/{v}/unblock",
            post(admin_unblock_version),
        )
        .merge(crate::relay::api_routes())
        .merge(crate::release_decision_http::api_routes())
        .merge(crate::federation::routes::api())
        .merge(crate::compute_pool::routes::api())
        .merge(p59_blocked_escalation::routes())
        .merge(p39_external_review::routes())
        .merge(p34_check_digests::routes())
        .merge(p32_document_review::routes())
        .merge(knowledge::routes())
        .merge(crate::federation::share::api())
        .fallback(not_found);

    Router::new()
        .route("/", get(crate::relay::landing))
        .nest("/portal/v1", api)
        .merge(crate::relay::ui_routes())
        .merge(crate::review_page::routes())
        .merge(crate::federation::routes::peer())
        .merge(crate::federation::share::peer())
        .fallback(not_found)
        .layer(cors)
        .with_state(state)
}

/// Takes a token from the client's bucket for the route's class; answers `429` when it is empty.
async fn rate_limit(
    axum::extract::State((s, class)): axum::extract::State<(PortalState, Class)>,
    req: Request,
    next: Next,
) -> Response {
    if s.inner.limiter.is_enabled() {
        let client = client_key(&req, s.inner.limiter.trust_proxy());
        if let Err(limited) = s.inner.limiter.check(class, &client) {
            return limited.into_response();
        }
    }
    next.run(req).await
}

/// The client address: the peer, or the last `X-Forwarded-For` entry when a trusted proxy sets it.
pub(crate) fn client_key(req: &Request, trust_proxy: bool) -> String {
    if trust_proxy {
        if let Some(last) = req
            .headers()
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.rsplit(',').next())
            .map(str::trim)
            .filter(|v| !v.is_empty())
        {
            return last.to_string();
        }
    }
    req.extensions()
        .get::<ConnectInfo<std::net::SocketAddr>>()
        .map(|c| c.0.ip().to_string())
        .unwrap_or_else(|| "unknown".into())
}

async fn not_found() -> ApiError {
    ApiError(MiniError::not_found("No such endpoint."))
}

async fn health() -> Json<Value> {
    Json(
        json!({"ok": true, "service": "mini-portal", "version": env!("CARGO_PKG_VERSION"), "api": "v1"}),
    )
}

async fn ready(State(s): State<PortalState>) -> (StatusCode, [(HeaderName, &'static str); 1], Json<Value>) {
    let probe = s.store.write(|_| Ok(()));
    let ok = matches!(tokio::time::timeout(std::time::Duration::from_secs(1), probe).await, Ok(Ok(())));
    let status = if ok { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE };
    (status, [(axum::http::header::CACHE_CONTROL, "no-store")], Json(json!({"ok": ok})))
}

/// Runs `f(tx, user)` in a write transaction.
macro_rules! write {
    ($state:expr, $caller:expr, |$tx:ident, $u:ident| $body:expr) => {{
        let user = $caller.user.clone();
        let v = $state
            .store
            .write(move |$tx| {
                let $u = &user;
                $body
            })
            .await?;
        Ok(Json(
            serde_json::to_value(v).map_err(|e| MiniError::internal(e.to_string()))?,
        ))
    }};
}
macro_rules! read {
    ($state:expr, $caller:expr, |$tx:ident, $u:ident| $body:expr) => {{
        let user = $caller.user.clone();
        let v = $state
            .store
            .read(move |$tx| {
                let $u = &user;
                $body
            })
            .await?;
        Ok(Json(
            serde_json::to_value(v).map_err(|e| MiniError::internal(e.to_string()))?,
        ))
    }};
}

use axum::extract::State;

// ---------------------------------------------------------------- auth and me

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegisterIn {
    email: String,
    name: String,
    password: String,
    #[serde(default)]
    invite_token: Option<String>,
    /// The one-time code printed at server start; needed only for the first account (the operator).
    #[serde(default)]
    setup_code: Option<String>,
}

async fn register(State(s): State<PortalState>, JsonIn(b): JsonIn<RegisterIn>) -> ApiResult {
    let hash = hash_password(b.password).await?;
    let closed = !s.self_serve;
    let (user, token, accepted) = s
        .store
        .write(move |tx| {
            service::register_with_setup(
                tx,
                &b.email,
                &b.name,
                &hash,
                b.invite_token.as_deref(),
                closed,
                service::SetupGate::Code(b.setup_code.as_deref()),
            )
        })
        .await?;
    Ok(Json(
        json!({"token": token, "user": user, "invite": accepted}),
    ))
}

#[derive(Deserialize)]
struct LoginIn {
    email: String,
    password: String,
    #[serde(default)]
    device: Option<DeviceIn>,
}

/// Login with a per-account failure budget on top of the per-address bucket (see `ratelimit`).
async fn login(State(s): State<PortalState>, JsonIn(b): JsonIn<LoginIn>) -> Response {
    let account = b.email.trim().to_ascii_lowercase();
    if let Err(limited) = s.inner.limiter.login_allowed(&account) {
        return limited.into_response();
    }
    match login_inner(&s, b).await {
        Ok(v) => {
            s.inner.limiter.login_succeeded(&account);
            v.into_response()
        }
        Err(e) => {
            if e.0.code == ErrorCode::Unauthenticated {
                s.inner.limiter.login_failed(&account);
            }
            e.into_response()
        }
    }
}

async fn login_inner(s: &PortalState, b: LoginIn) -> ApiResult {
    let email = b.email.trim().to_ascii_lowercase();
    let found = s.store.read(move |tx| tx.user_by_email(&email)).await?;
    let bad = || {
        ApiError(MiniError::new(
            ErrorCode::Unauthenticated,
            "Email or password is incorrect.",
        ))
    };
    let Some((user, hash)) = found else {
        let dummy = s.inner.dummy_hash.get().cloned();
        let dummy = match dummy {
            Some(d) => d,
            None => {
                let d = hash_password("not-a-real-password".into()).await?;
                let _ = s.inner.dummy_hash.set(d.clone());
                d
            }
        };
        let _ = verify_password(b.password, dummy).await;
        return Err(bad());
    };
    if !verify_password(b.password, hash).await? {
        return Err(bad());
    }
    let device = b.device;
    let (user, token, device) = s
        .store
        .write(move |tx| {
            let (token, device) = service::create_session(tx, &user, device)?;
            service::audit(
                tx,
                None,
                Some(&user),
                "auth.login",
                "user",
                &user.id,
                json!({"deviceId": device.as_ref().map(|d| d.id.clone())}),
            )?;
            Ok((user, token, device))
        })
        .await?;
    Ok(Json(
        json!({"token": token, "user": user, "device": device}),
    ))
}

#[derive(Deserialize)]
struct VerifyPasswordIn {
    password: String,
}

/// Whether `password` is the signed-in account's password. Creates no device or token and writes no
/// audit row. It shares the account's login failure budget with `login`, so it cannot be used to
/// guess faster than `login` allows.
async fn verify_password_route(
    State(s): State<PortalState>,
    Auth(c): Auth,
    JsonIn(b): JsonIn<VerifyPasswordIn>,
) -> Response {
    let account = c.user.email.trim().to_ascii_lowercase();
    if let Err(limited) = s.inner.limiter.login_allowed(&account) {
        return limited.into_response();
    }
    let email = account.clone();
    let found = match s.store.read(move |tx| tx.user_by_email(&email)).await {
        Ok(f) => f,
        Err(e) => return ApiError(e).into_response(),
    };
    let Some((_, hash)) = found else {
        return ApiError(MiniError::new(
            ErrorCode::Unauthenticated,
            "Sign in to continue.",
        ))
        .into_response();
    };
    match verify_password(b.password, hash).await {
        Ok(valid) => {
            if valid {
                s.inner.limiter.login_succeeded(&account);
            } else {
                s.inner.limiter.login_failed(&account);
            }
            Json(json!({"valid": valid})).into_response()
        }
        Err(e) => ApiError(e).into_response(),
    }
}

async fn logout(State(s): State<PortalState>, AuthAllowPending(c): AuthAllowPending) -> ApiResult {
    let v = s.store.write(move |tx| service::logout(tx, &c)).await?;
    Ok(Json(v))
}

async fn me(State(s): State<PortalState>, AuthAllowPending(c): AuthAllowPending) -> ApiResult {
    read!(s, c, |tx, u| service::me(tx, u))
}

async fn me_devices(
    State(s): State<PortalState>,
    AuthAllowPending(c): AuthAllowPending,
) -> ApiResult {
    read!(s, c, |tx, u| service::my_devices(tx, u))
}

// ---------------------------------------------------------------- orgs and members

#[derive(Deserialize)]
struct CreateOrgIn {
    name: String,
    #[serde(default)]
    slug: Option<String>,
}

async fn list_orgs(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    read!(s, c, |tx, u| orgs::list_my_orgs(tx, u))
}

async fn create_org(
    State(s): State<PortalState>,
    Auth(c): Auth,
    JsonIn(b): JsonIn<CreateOrgIn>,
) -> ApiResult {
    let self_serve = s.self_serve;
    write!(s, c, |tx, u| {
        let o = orgs::create_org(tx, u, &b.name, b.slug.as_deref(), self_serve)?;
        orgs::get_org(tx, u, &o.id)
    })
}

async fn get_org(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::get_org(tx, u, &org))
}

async fn patch_org(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<orgs::OrgPatch>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::patch_org(tx, u, &org, b))
}

#[derive(Deserialize, Default)]
struct MembersQ {
    q: Option<String>,
    role: Option<String>,
    status: Option<String>,
}

async fn list_members(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(q): Q<MembersQ>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::list_members(
        tx,
        u,
        &org,
        q.q.as_deref(),
        q.role.as_deref(),
        q.status.as_deref()
    ))
}

#[derive(Deserialize, Default)]
struct PeopleQ {
    q: Option<String>,
    cursor: Option<String>,
    limit: Option<usize>,
}

async fn list_people(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(q): Q<PeopleQ>,
) -> ApiResult {
    read!(s, c, |tx, u| people::list_people(tx, u, &org, q.q.as_deref(), q.cursor.as_deref().filter(|c| !c.is_empty()), q.limit))
}

async fn get_network(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::network::network(tx, u, &org))
}

async fn patch_member(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, user)): Path<(String, String)>,
    JsonIn(b): JsonIn<people::MemberPatch>,
) -> ApiResult {
    write!(s, c, |tx, u| people::patch_member(tx, u, &org, &user, b))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OffboardIn {
    #[serde(default)]
    transfer_to: Option<String>,
    #[serde(default)]
    at: Option<i64>,
}

async fn offboard_member(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, user)): Path<(String, String)>,
    JsonIn(b): JsonIn<OffboardIn>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::offboard(
        tx,
        u,
        &org,
        &user,
        b.transfer_to.as_deref().filter(|t| !t.is_empty()),
        b.at
    ))
}

async fn delete_member(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, user)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::remove_member(tx, u, &org, &user))
}

async fn list_invites(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::list_invites(tx, u, &org))
}

async fn create_invite(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<orgs::InviteIn>,
) -> ApiResult {
    let url = s.public_url.clone();
    write!(s, c, |tx, u| orgs::create_invite(
        tx,
        u,
        &org,
        b,
        url.as_deref()
    ))
}

async fn revoke_invite(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::revoke_invite(tx, u, &org, &id))
}

#[derive(Deserialize)]
struct TokenIn {
    token: String,
}

async fn accept_invite(
    State(s): State<PortalState>,
    Auth(c): Auth,
    JsonIn(b): JsonIn<TokenIn>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::accept_invite(tx, u, &b.token))
}

async fn preview_invite(State(s): State<PortalState>, Path(token): Path<String>) -> ApiResult {
    Ok(Json(
        s.store
            .read(move |tx| orgs::preview_invite(tx, &token))
            .await?,
    ))
}

// ---------------------------------------------------------------- workspaces and projects

#[derive(Deserialize)]
struct NameIn {
    name: String,
    #[serde(default)]
    slug: Option<String>,
}

async fn list_workspaces(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::list_workspaces(tx, u, &org))
}

async fn create_workspace(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<NameIn>,
) -> ApiResult {
    write!(s, c, |tx, u| {
        let w = orgs::create_workspace(tx, u, &org, &b.name, b.slug.as_deref())?;
        orgs::get_workspace(tx, u, &w.id)
    })
}

async fn get_workspace(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::get_workspace(tx, u, &ws))
}

async fn patch_workspace(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    JsonIn(b): JsonIn<orgs::WorkspacePatch>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::patch_workspace(tx, u, &ws, b))
}

async fn delete_workspace(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::delete_workspace(tx, u, &ws))
}

async fn ws_members(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::scope_members(
        tx,
        u,
        MemberScope::Workspace,
        &ws
    ))
}

async fn put_ws_members(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    JsonIn(b): JsonIn<orgs::MembersIn>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::put_scope_members(
        tx,
        u,
        MemberScope::Workspace,
        &ws,
        b
    ))
}

async fn list_projects(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::list_projects(tx, u, &ws))
}

async fn create_project(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    JsonIn(b): JsonIn<orgs::ProjectCreateIn>,
) -> ApiResult {
    write!(s, c, |tx, u| {
        let p = orgs::create_project_with_metadata(tx, u, &ws, b)?;
        orgs::get_project(tx, u, &p.id)
    })
}

async fn get_project(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::get_project(tx, u, &p))
}

async fn workspace_project_summaries(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| {
        service::project_management::workspace_project_summaries(tx, u, &ws)
    })
}

async fn preview_project_export(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::project_transfer::preview(tx, u, &p))
}

async fn export_project(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    JsonIn(b): JsonIn<service::project_transfer::ExportIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::project_transfer::export(tx, u, &p, b))
}

async fn import_project(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    JsonIn(b): JsonIn<service::project_transfer::ImportIn>,
) -> ApiResult {
    let url = s.public_url.clone();
    write!(s, c, |tx, u| service::project_transfer::import(
        tx,
        u,
        &ws,
        b,
        url.as_deref()
    ))
}

async fn project_summary(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| {
        service::project_management::project_summary_by_id(tx, u, &p)
    })
}

async fn project_search(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    Q(q): Q<service::project_search::ProjectSearchQ>,
) -> ApiResult {
    read!(s, c, |tx, u| service::project_search::search(tx, u, &p, &q))
}

async fn list_workspace_milestones(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| {
        service::project_management::list_workspace_milestones(tx, u, &ws)
    })
}

async fn create_workspace_milestone(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    JsonIn(b): JsonIn<service::project_management::MilestoneIn>,
) -> ApiResult {
    write!(s, c, |tx, u| {
        service::project_management::create_workspace_milestone(tx, u, &ws, b)
    })
}

async fn list_project_milestones(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| {
        service::project_management::list_project_milestones(tx, u, &p)
    })
}

async fn create_project_milestone(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    JsonIn(b): JsonIn<service::project_management::MilestoneIn>,
) -> ApiResult {
    write!(s, c, |tx, u| {
        service::project_management::create_project_milestone(tx, u, &p, b)
    })
}

async fn patch_milestone(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::project_management::MilestonePatch>,
) -> ApiResult {
    write!(s, c, |tx, u| service::project_management::patch_milestone(
        tx, u, &id, b
    ))
}

async fn list_portfolios(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::portfolio::list_portfolios(tx, u, &org))
}

async fn create_portfolio(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<service::portfolio::PortfolioIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::portfolio::create_portfolio(tx, u, &org, b))
}

async fn read_portfolio(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::portfolio::read_portfolio(tx, u, &id))
}

async fn review_portfolio(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    write!(s, c, |tx, u| service::portfolio::record_review(tx, u, &id))
}

async fn share_portfolio_item(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::portfolio::ShareIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::portfolio::share_item(tx, u, &id, b))
}

async fn withdraw_portfolio_share(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, share)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| service::portfolio::withdraw_share(tx, u, &id, &share))
}

async fn add_portfolio_dependency(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::portfolio::DependencyIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::portfolio::add_dependency(tx, u, &id, b))
}

async fn delete_milestone(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    write!(s, c, |tx, u| service::project_management::delete_milestone(
        tx, u, &id
    ))
}

#[derive(Debug, Deserialize, Default)]
struct ProjectUpdatesQ {
    limit: Option<i64>,
}

async fn list_project_updates(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    Q(q): Q<ProjectUpdatesQ>,
) -> ApiResult {
    read!(s, c, |tx, u| {
        service::project_management::list_project_updates(tx, u, &p, q.limit)
    })
}

async fn create_project_update(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    JsonIn(b): JsonIn<service::project_management::ProjectUpdateIn>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let user = c.user.clone();
    let result = s
        .store
        .write(move |tx| service::project_management::create_project_update(tx, &user, &p, b))
        .await?;
    Ok((StatusCode::CREATED, Json(result)))
}

async fn delete_project_update(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    write!(s, c, |tx, u| {
        service::project_management::delete_project_update(tx, u, &id)
    })
}

async fn patch_project(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    JsonIn(b): JsonIn<orgs::ProjectPatch>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::patch_project(tx, u, &p, b))
}

async fn delete_project(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::delete_project(tx, u, &p))
}

async fn project_members(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::scope_members(
        tx,
        u,
        MemberScope::Project,
        &p
    ))
}

async fn add_ws_member(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    JsonIn(b): JsonIn<orgs::MemberIn>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::add_scope_member(tx, u, MemberScope::Workspace, &ws, b))
}

async fn remove_ws_member(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((ws, user)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::remove_scope_member(tx, u, MemberScope::Workspace, &ws, &user))
}

async fn add_project_member(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    JsonIn(b): JsonIn<orgs::MemberIn>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::add_scope_member(tx, u, MemberScope::Project, &p, b))
}

async fn remove_project_member(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((p, user)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::remove_scope_member(tx, u, MemberScope::Project, &p, &user))
}

async fn put_project_members(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    JsonIn(b): JsonIn<orgs::MembersIn>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::put_scope_members(
        tx,
        u,
        MemberScope::Project,
        &p,
        b
    ))
}

async fn project_access(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::project_access::access(tx, u, &p))
}
async fn preview_project_access(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    JsonIn(b): JsonIn<service::project_access::Change>,
) -> ApiResult {
    read!(s, c, |tx, u| service::project_access::preview(tx, u, &p, b))
}
async fn apply_project_access(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    JsonIn(b): JsonIn<service::project_access::ApplyIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::project_access::apply(tx, u, &p, b))
}
async fn my_access_notices(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    read!(s, c, |tx, u| service::project_access::my_notices(tx, u))
}
// ---------------------------------------------------------------- packages

pub(crate) fn store_package_blob(blobs: &std::path::Path, digest: &str, bytes: &[u8]) -> std::io::Result<()> {
    #[cfg(not(windows))]
    use std::fs::rename as rename_package_blob;
    use std::fs::{self, File, OpenOptions};
    use std::io::{self, Read, Write};

    // Use an absolute, verbatim path for the Win32 rename below.
    #[cfg(windows)]
    let canonical_blobs = blobs.canonicalize()?;
    #[cfg(windows)]
    let blobs = canonical_blobs.as_path();

    let path = blobs.join(digest);
    let write_blob = match fs::symlink_metadata(&path) {
        Ok(metadata) => {
            let invalid_blob = || {
                io::Error::new(io::ErrorKind::InvalidData, "existing package blob does not match upload")
            };
            let expected_size = bytes.len() as u64;
            if !metadata.is_file() || metadata.len() != expected_size {
                return Err(invalid_blob());
            }
            let mut file = File::open(&path)?;
            let mut checksum = sha2::Sha256::new();
            let size = io::copy(&mut (&mut file).take(expected_size + 1), &mut checksum)?;
            if size != expected_size || hex::encode(checksum.finalize()) != digest {
                return Err(invalid_blob());
            }
            #[cfg(unix)]
            file.sync_all()?;
            // Windows uses a write-through rename to persist the directory entry.
            cfg!(windows)
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => true,
        Err(e) => return Err(e),
    };

    if write_blob {
        let tmp = blobs.join(format!(".{digest}.{}.tmp", mini_contract::new_id("up")));
        let mut file = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        let written = file.write_all(bytes).and_then(|()| file.sync_all());
        drop(file);
        let stored = written.and_then(|()| rename_package_blob(&tmp, &path));
        if stored.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        stored?;
    }

    #[cfg(unix)]
    {
        File::open(blobs)?.sync_all()?;
        // The portal may have just created the blobs directory on startup.
        File::open(blobs.join(".."))?.sync_all()?;
    }
    Ok(())
}

#[cfg(windows)]
fn rename_package_blob(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
    }
    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;
    let from: Vec<_> = from.as_os_str().encode_wide().chain([0]).collect();
    let to: Vec<_> = to.as_os_str().encode_wide().chain([0]).collect();
    let flags = MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH;
    // SAFETY: Both paths are NUL-terminated and stay alive through the call.
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), flags) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

/// Scans, stores the blob (content-addressed) and records the version + listing.
pub(crate) async fn publish_bytes(
    s: &PortalState,
    user: &User,
    bytes: Vec<u8>,
    input: packages::PublishIn,
) -> MiniResult<Value> {
    if bytes.len() > scan::MAX_PACKAGE_BYTES {
        return Err(MiniError::invalid("Packages are limited to 50 MB."));
    }
    let (result, bytes) = blocking(move || (scan::scan(&bytes), bytes)).await?;
    if !result.ok() {
        let msg = result
            .findings
            .iter()
            .find(|f| f.level == scan::Level::Block)
            .map(|f| f.message.clone())
            .unwrap_or_else(|| "The package did not pass the scan.".into());
        return Err(MiniError::invalid(msg).with_detail(json!({"scan": result.to_json()})));
    }
    let result = Arc::new(result);
    {
        let (r, u, i) = (result.clone(), user.clone(), input.clone());
        s.store
            .read(move |tx| packages::check_publish(tx, &u, &r, &i))
            .await?;
    }
    // Persist the blob and its name before making the version visible in SQLite.
    let (scanned, blobs) = (result.clone(), s.blobs.clone());
    blocking(move || store_package_blob(&blobs, &scanned.sha256, &bytes))
        .await?
        .map_err(|e| MiniError::internal(format!("cannot store package: {e}")))?;
    let u = user.clone();
    s.store
        .write(move |tx| packages::publish(tx, &u, &result, input))
        .await
}

fn publish_in(
    scope_kind: Option<&str>,
    scope_id: Option<String>,
    availability: Option<&str>,
) -> MiniResult<packages::PublishIn> {
    let scope_kind = parse_scope(scope_kind.unwrap_or("user"))?;
    let availability = Availability::parse(
        availability
            .filter(|a| !a.is_empty())
            .unwrap_or("available"),
    )?;
    let scope_id = scope_id.filter(|s| !s.is_empty());
    Ok(packages::PublishIn {
        scope_kind,
        scope_id,
        availability,
    })
}

async fn upload_package(
    State(s): State<PortalState>,
    Auth(c): Auth,
    mut mp: Multipart,
) -> ApiResult {
    let (mut file, mut scope_kind, mut scope_id, mut availability) = (None, None, None, None);
    while let Some(field) = mp
        .next_field()
        .await
        .map_err(|e| MiniError::invalid(format!("bad upload: {e}")))?
    {
        let name = field.name().unwrap_or_default().to_string();
        match name.as_str() {
            "file" => {
                let b = field
                    .bytes()
                    .await
                    .map_err(|e| MiniError::invalid(format!("bad upload: {e}")))?;
                file = Some(b.to_vec());
            }
            "scopeKind" | "scopeId" | "availability" => {
                let t = field
                    .text()
                    .await
                    .map_err(|e| MiniError::invalid(format!("bad upload: {e}")))?;
                let t = t.trim().to_string();
                match name.as_str() {
                    "scopeKind" => scope_kind = Some(t),
                    "scopeId" => scope_id = Some(t),
                    _ => availability = Some(t),
                }
            }
            _ => {}
        }
    }
    let bytes =
        file.ok_or_else(|| MiniError::invalid("Attach the .minipkg as the 'file' field."))?;
    let input = publish_in(scope_kind.as_deref(), scope_id, availability.as_deref())?;
    Ok(Json(publish_bytes(&s, &c.user, bytes, input).await?))
}

async fn get_package(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| packages::get_package(tx, u, &id))
}

async fn list_versions(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| packages::list_versions(tx, u, &id))
}

async fn download(
    State(s): State<PortalState>,
    Auth(c): Auth,
    headers: HeaderMap,
    Path((id, v)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let user = c.user.clone();
    let (pid, ver) = (id.clone(), v.clone());
    let row = s
        .store
        .write(move |tx| packages::authorize_download(tx, &user, &pid, &ver))
        .await?;
    if !row.blob_key.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return Err(MiniError::internal("corrupt blob key").into());
    }
    let etag = format!("\"{}\"", row.sha256);
    if headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|inm| inm == etag || inm.trim_matches('"') == row.sha256)
    {
        return Ok(Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(header::ETAG, etag)
            .header(header::CACHE_CONTROL, "private, max-age=3600")
            .header("x-mini-sha256", row.sha256)
            .body(Body::empty())
            .map_err(|e| MiniError::internal(e.to_string()))?);
    }
    let bytes = tokio::fs::read(s.blobs.join(&row.blob_key))
        .await
        .map_err(|e| MiniError::internal(format!("package file missing: {e}")))?;
    let safe = |x: &str| {
        x.chars()
            .filter(|c| c.is_ascii_alphanumeric() || ".-_".contains(*c))
            .collect::<String>()
    };
    let disposition = format!(
        "attachment; filename=\"{}-{}.minipkg\"",
        safe(&id),
        safe(&v)
    );
    Ok(Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/zip")
        .header(header::CONTENT_DISPOSITION, disposition)
        .header(header::ETAG, etag)
        .header(header::CACHE_CONTROL, "private, max-age=3600")
        .header("x-mini-sha256", row.sha256)
        .body(Body::from(bytes))
        .map_err(|e| MiniError::internal(e.to_string()))?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListingIn {
    scope_kind: String,
    #[serde(default)]
    scope_id: Option<String>,
    #[serde(default)]
    availability: Option<String>,
}

async fn request_listing(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, v)): Path<(String, String)>,
    JsonIn(b): JsonIn<ListingIn>,
) -> ApiResult {
    let input = publish_in(Some(&b.scope_kind), b.scope_id, b.availability.as_deref())?;
    write!(s, c, |tx, u| packages::request_listing(
        tx, u, &id, &v, input
    ))
}

#[derive(Deserialize, Default)]
struct CatalogQ {
    org: Option<String>,
    workspace: Option<String>,
    project: Option<String>,
    q: Option<String>,
}

async fn catalog(State(s): State<PortalState>, Auth(c): Auth, Q(q): Q<CatalogQ>) -> ApiResult {
    let q = packages::CatalogQuery {
        org: q.org,
        workspace: q.workspace,
        project: q.project,
        q: q.q,
    };
    read!(s, c, |tx, u| packages::catalog(tx, u, &q))
}

/// Where imported apps came from, and (operator only) the last bundle import with its reason.
async fn catalog_bundle_status(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    read!(s, c, |tx, u| crate::catalog_bundle::import::status(tx, u))
}

// ---------------------------------------------------------------- staged rollouts

async fn list_rollouts(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| rollouts::list(tx, u, &org))
}

async fn create_rollout(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<rollouts::CreateIn>,
) -> ApiResult {
    write!(s, c, |tx, u| rollouts::create(tx, u, &org, b))
}

async fn get_rollout(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| rollouts::get(tx, u, &id))
}

async fn report_rollout_check(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<rollouts::CheckIn>,
) -> ApiResult {
    write!(s, c, |tx, u| rollouts::report_check(tx, u, &id, b))
}

/// `promote`, `pause`, `resume`, `stop` or `rollback`, with an optional `{"note": ...}`.
async fn change_rollout_stage(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, action)): Path<(String, String)>,
    JsonIn(b): JsonIn<rollouts::StageIn>,
) -> ApiResult {
    write!(s, c, |tx, u| rollouts::change_stage(tx, u, &id, &action, b))
}

#[derive(Deserialize, Default)]
struct PendingQ {
    org: Option<String>,
    scope: Option<String>,
}

async fn pending_listings(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Q(q): Q<PendingQ>,
) -> ApiResult {
    read!(s, c, |tx, u| packages::pending(
        tx,
        u,
        q.org.as_deref(),
        q.scope.as_deref()
    ))
}

async fn decide_listing(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<packages::DecideIn>,
) -> ApiResult {
    write!(s, c, |tx, u| packages::decide(tx, u, &id, b))
}

async fn withdraw_listing(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    write!(s, c, |tx, u| packages::withdraw(tx, u, &id))
}

#[derive(Deserialize, Default)]
struct StatusQ {
    status: Option<String>,
}

async fn org_listings(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(q): Q<StatusQ>,
) -> ApiResult {
    read!(s, c, |tx, u| packages::org_listings(
        tx,
        u,
        &org,
        q.status.as_deref()
    ))
}

// ---------------------------------------------------------------- templates, policies, audit

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TemplateIn {
    #[serde(default)]
    scope_kind: Option<String>,
    #[serde(default)]
    scope_id: Option<String>,
    name: String,
    #[serde(default)]
    items: Vec<TemplateItem>,
}

async fn list_templates(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| admin::list_templates(tx, u, &org))
}

async fn create_template(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<TemplateIn>,
) -> ApiResult {
    let kind = parse_scope(b.scope_kind.as_deref().unwrap_or("org"))?;
    write!(s, c, |tx, u| admin::create_template(
        tx,
        u,
        &org,
        kind,
        b.scope_id.as_deref(),
        &b.name,
        b.items
    )
    .map(|t| json!({"template": t})))
}

async fn update_template(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<admin::TemplatePatch>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::update_template(tx, u, &id, b)
        .map(|t| json!({"template": t})))
}

async fn delete_template(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::delete_template(tx, u, &id))
}

#[derive(Deserialize, Default)]
struct EffectiveQ {
    workspace: Option<String>,
}

async fn effective_template(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(q): Q<EffectiveQ>,
) -> ApiResult {
    read!(s, c, |tx, u| admin::effective_template(
        tx,
        u,
        &org,
        q.workspace.as_deref()
    ))
}

fn etag_json_response(headers: &HeaderMap, value: Value) -> Result<Response, ApiError> {
    let body = serde_json::to_vec(&value).map_err(|e| ApiError(MiniError::internal(e.to_string())))?;
    let digest = sha2::Sha256::digest(&body);
    let etag = format!("\"{}\"", hex::encode(&digest[..12]));
    if let Some(inm) = headers.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) {
        if inm.split(',').map(str::trim).any(|tag| tag == "*" || tag == etag || tag.strip_prefix("W/") == Some(etag.as_str())) {
            return Ok(Response::builder()
                .status(StatusCode::NOT_MODIFIED)
                .header(header::ETAG, etag)
                .header(header::CACHE_CONTROL, "private, no-cache")
                .body(Body::empty())
                .unwrap());
        }
    }
    Ok(Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ETAG, etag)
        .header(header::CACHE_CONTROL, "private, no-cache")
        .body(Body::from(body))
        .unwrap())
}

async fn effective_policy(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let val = s.store.read(move |tx| admin::effective_policy(tx, &c.user, &org)).await?;
    etag_json_response(&headers, val)
}

async fn list_skills(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(q): Q<SkillScopeQ>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let val = if q.workspace.is_some() || q.project.is_some() {
        s.store.read(move |tx| service::skills::list_effective(tx, &c.user, &org, q.workspace.as_deref(), q.project.as_deref())).await?
    } else {
        s.store.read(move |tx| service::skills::list(tx, &c.user, &org)).await?
    };
    etag_json_response(&headers, val)
}

#[derive(Deserialize, Default)]
struct SkillScopeQ { workspace: Option<String>, project: Option<String> }

async fn list_workspace_skills(State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::skills::list_scoped(tx,u,"workspace",&ws))
}
async fn publish_workspace_skill(State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::skills::publish_scoped(tx,u,"workspace",&ws,b))
}
async fn retract_workspace_skill(State(s): State<PortalState>, Auth(c): Auth, Path((ws,name)): Path<(String,String)>) -> ApiResult {
    write!(s, c, |tx, u| service::skills::retract_scoped(tx,u,"workspace",&ws,&name))
}
async fn get_workspace_skill(State(s): State<PortalState>, Auth(c): Auth, Path((ws,name)): Path<(String,String)>, Q(q): Q<SkillQ>) -> ApiResult {
    read!(s, c, |tx, u| service::skills::get_scoped(tx,u,"workspace",&ws,&name,q.version))
}
async fn workspace_skill_versions(State(s): State<PortalState>, Auth(c): Auth, Path((ws,name)): Path<(String,String)>) -> ApiResult {
    read!(s, c, |tx, u| service::skills::scoped_versions(tx,u,"workspace",&ws,&name))
}
async fn list_project_skills(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::skills::list_scoped(tx,u,"project",&p))
}
async fn publish_project_skill(State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::skills::publish_scoped(tx,u,"project",&p,b))
}
async fn retract_project_skill(State(s): State<PortalState>, Auth(c): Auth, Path((p,name)): Path<(String,String)>) -> ApiResult {
    write!(s, c, |tx, u| service::skills::retract_scoped(tx,u,"project",&p,&name))
}
async fn get_project_skill(State(s): State<PortalState>, Auth(c): Auth, Path((p,name)): Path<(String,String)>, Q(q): Q<SkillQ>) -> ApiResult {
    read!(s, c, |tx, u| service::skills::get_scoped(tx,u,"project",&p,&name,q.version))
}
async fn project_skill_versions(State(s): State<PortalState>, Auth(c): Auth, Path((p,name)): Path<(String,String)>) -> ApiResult {
    read!(s, c, |tx, u| service::skills::scoped_versions(tx,u,"project",&p,&name))
}

async fn list_joint_runs(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::joint_run::list(tx, u, &org))
}

async fn get_joint_run(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    read!(s, c, |tx, u| service::joint_run::get(tx, u, &org, &id))
}

async fn propose_joint_run(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::joint_run::propose(tx, u, &org, b))
}

async fn approve_joint_run(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    let user = c.user.clone();
    let first = {
        let (user, org, id) = (user.clone(), org.clone(), id.clone());
        s.store.write(move |tx| service::joint_run::approve(tx, &user, &org, &id)).await
    };
    match first {
        Ok(v) => Ok(Json(serde_json::to_value(v).map_err(|e| MiniError::internal(e.to_string()))?)),
        Err(e) => {
            // The refusal rolled the transaction back; keep a record of it in its own.
            if e.detail.as_ref().and_then(|d| d.get("reason")).and_then(Value::as_str) == Some("sponsor_capacity") {
                let _ = s.store.write(move |tx| service::joint_run::note_capacity_block(tx, &user, &org, &id)).await;
            }
            Err(e.into())
        }
    }
}

async fn decline_joint_run(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::joint_run::decline(tx, u, &org, &id, b))
}

async fn cancel_joint_run(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    write!(s, c, |tx, u| service::joint_run::cancel(tx, u, &org, &id))
}

async fn attempt_joint_run(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::joint_run::record_attempt(tx, u, &org, &id, b))
}

async fn reconcile_joint_run(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    write!(s, c, |tx, u| service::joint_run::reconcile(tx, u, &org, &id))
}

async fn list_kits(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::kits::list(tx, u, &org))
}

async fn get_kit(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, name)): Path<(String, String)>,
    Q(q): Q<SkillQ>,
) -> ApiResult {
    read!(s, c, |tx, u| service::kits::get(tx, u, &org, &name, q.version))
}

async fn kit_versions(State(s): State<PortalState>, Auth(c): Auth, Path((org, name)): Path<(String, String)>) -> ApiResult {
    read!(s, c, |tx, u| service::kits::versions(tx, u, &org, &name))
}

async fn publish_kit(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::kits::publish(tx, u, &org, b))
}

async fn retract_kit(State(s): State<PortalState>, Auth(c): Auth, Path((org, name)): Path<(String, String)>) -> ApiResult {
    write!(s, c, |tx, u| service::kits::retract(tx, u, &org, &name))
}

#[derive(Deserialize, Default)]
struct SkillQ {
    version: Option<i64>,
}

async fn get_skill(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, name)): Path<(String, String)>,
    Q(q): Q<SkillQ>,
) -> ApiResult {
    read!(s, c, |tx, u| service::skills::get(
        tx, u, &org, &name, q.version
    ))
}

async fn skill_versions(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, name)): Path<(String, String)>,
) -> ApiResult {
    read!(s, c, |tx, u| service::skills::versions(tx, u, &org, &name))
}

async fn publish_skill(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<Value>,
) -> ApiResult {
    write!(s, c, |tx, u| service::skills::publish(tx, u, &org, b))
}

async fn retract_skill(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, name)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| service::skills::retract(tx, u, &org, &name))
}

async fn get_gateway(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::gateway::get(tx, u, &org))
}

async fn put_gateway(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::gateway::put(tx, u, &org, b))
}

async fn meter_gateway(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::gateway::meter(tx, u, &org, b))
}

/// `GET /orgs/{org}/gateway/requests`: the gateway's decision log, scoped to what the caller's role permits.
async fn gateway_requests(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<std::collections::BTreeMap<String, String>>) -> ApiResult {
    let q = serde_json::to_value(q).unwrap_or_default();
    read!(s, c, |tx, u| service::gateway_log::list(tx, u, &org, &q))
}

/// `POST /orgs/{org}/gateway/reconcile`: what the Portal booked for one Agent run next to the run's own outcome.
async fn gateway_reconcile(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    read!(s, c, |tx, u| service::gateway_log::reconcile(tx, u, &org, &b))
}

/// Prompts with files and long histories are larger than the default 2 MB body limit.
fn gateway_body_limit() -> DefaultBodyLimit {
    DefaultBodyLimit::max(32 * 1024 * 1024)
}

/// Anthropic's own SDKs send the key as `x-api-key`: accept the portal token there too (the gateway routes only).
async fn x_api_key_as_bearer(mut req: Request, next: Next) -> Response {
    if !req.headers().contains_key(header::AUTHORIZATION) {
        let key = req.headers().get("x-api-key").and_then(|v| v.to_str().ok()).map(|k| format!("Bearer {}", k.trim()));
        if let Some(v) = key.and_then(|k| HeaderValue::from_str(&k).ok()) {
            req.headers_mut().insert(header::AUTHORIZATION, v);
        }
    }
    next.run(req).await
}

impl FromRequest<PortalState> for crate::gateway_proxy::GatewayJson {
    type Rejection = Response;

    async fn from_request(req: Request, state: &PortalState) -> Result<Self, Self::Rejection> {
        let permit = state.inner.gateway_admission.acquire_preflight().map_err(|e| ApiError(e).into_response())?;
        let JsonIn(body) = JsonIn::<Value>::from_request(req, state).await?;
        Ok(Self(body, permit))
    }
}

/// `POST /orgs/{org}/gateway/v1/messages`: the org's Anthropic provider, same wire format, metered.
async fn gateway_messages(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, headers: HeaderMap, b: crate::gateway_proxy::GatewayJson) -> Result<Response, ApiError> {
    Ok(crate::gateway_proxy::handle(s.store.clone(), s.inner.gateway_admission.clone(), c.user, org, service::gateway::Wire::Anthropic, headers, b).await?)
}

/// `POST /orgs/{org}/gateway/v1/chat/completions`: the org's OpenAI or OpenAI-compatible provider, metered.
async fn gateway_chat_completions(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, headers: HeaderMap, b: crate::gateway_proxy::GatewayJson) -> Result<Response, ApiError> {
    Ok(crate::gateway_proxy::handle(s.store.clone(), s.inner.gateway_admission.clone(), c.user, org, service::gateway::Wire::OpenAi, headers, b).await?)
}

async fn list_bots(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::bots::list(tx, u, &org))
}

async fn create_bot(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::bots::create(tx, u, &org, b))
}

async fn patch_bot(State(s): State<PortalState>, Auth(c): Auth, Path((org, bot)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::bots::patch(tx, u, &org, &bot, b))
}

async fn delete_bot(State(s): State<PortalState>, Auth(c): Auth, Path((org, bot)): Path<(String, String)>) -> ApiResult {
    write!(s, c, |tx, u| service::bots::delete(tx, u, &org, &bot))
}

async fn list_bot_members(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::bots::members(tx, u, &org))
}

async fn register_bot_member(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::bots::register_member(tx, u, &org, b))
}

#[derive(Deserialize)]
struct AddressQuery {
    address: String,
}

async fn unregister_bot_member(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<AddressQuery>) -> ApiResult {
    write!(s, c, |tx, u| service::bots::unregister_member(tx, u, &org, &q.address))
}

async fn org_work(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<tasks::work::WorkQuery>) -> ApiResult {
    read!(s, c, |tx, u| tasks::work::list(tx, u, &org, &q))
}

async fn control_room(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| tasks::run_control::room(tx, u, &org))
}

async fn get_task_control(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| tasks::run_control::get(tx, u, &id))
}

async fn pause_task_dispatch(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<tasks::run_control::PauseIn>) -> ApiResult {
    write!(s, c, |tx, u| tasks::run_control::pause(tx, u, &id, b))
}

async fn resume_task_dispatch(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<tasks::run_control::ResumeIn>) -> ApiResult {
    write!(s, c, |tx, u| tasks::run_control::resume(tx, u, &id, b))
}

async fn renew_task_work(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<tasks::work::RenewIn>) -> ApiResult {
    write!(s, c, |tx, u| tasks::work::renew(tx, u, &id, b))
}

async fn get_task_work(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| tasks::work::get(tx, u, &id))
}

async fn post_task_work(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<tasks::work::WorkIn>) -> ApiResult {
    write!(s, c, |tx, u| tasks::work::transition(tx, u, &id, b))
}

async fn get_access(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::access::get(tx, u, &org))
}

async fn put_access(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::access::put(tx, u, &org, b))
}

async fn list_policies(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| admin::list_policies(tx, u, &org))
}

async fn put_policy(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, area)): Path<(String, String)>,
    JsonIn(b): JsonIn<Value>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::put_policy_draft(tx, u, &org, &area, b)
        .map(|p| json!({"policy": p})))
}

async fn publish_policy(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, area)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::publish_policy(tx, u, &org, &area)
        .map(|p| json!({"policy": p})))
}

async fn create_policy_preview(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, area)): Path<(String, String)>,
    JsonIn(b): JsonIn<crate::service::policy_preview::PreviewIn>,
) -> ApiResult {
    write!(s, c, |tx, u| crate::service::policy_preview::create_preview(tx, u, &org, &area, b))
}

#[derive(Deserialize, Default)]
struct PreviewQ {
    team: Option<String>,
}

async fn get_policy_preview(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, area, id)): Path<(String, String, String)>,
    Q(q): Q<PreviewQ>,
) -> ApiResult {
    read!(s, c, |tx, u| crate::service::policy_preview::get_preview(tx, u, &org, &area, &id, q.team.as_deref()))
}

async fn publish_policy_previewed(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, area, id)): Path<(String, String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| crate::service::policy_preview::publish_previewed(tx, u, &org, &area, &id))
}

#[derive(Deserialize, Default)]
struct AuditQ {
    actor: Option<String>,
    action: Option<String>,
    target: Option<String>,
    since: Option<i64>,
    limit: Option<i64>,
}

async fn audit(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(q): Q<AuditQ>,
) -> ApiResult {
    read!(s, c, |tx, u| admin::query_audit(
        tx, u, &org, q.actor, q.action, q.target, q.since, q.limit
    ))
}

async fn audit_csv(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<AuditQ>) -> Result<Response, ApiError> {
    let user=c.user.clone();
    let rows=s.store.read(move |tx| admin::audit_csv_rows(tx,&user,&org,q.actor,q.action,q.target,q.since,q.limit)).await?;
    let stream = futures_util::stream::iter(rows.into_iter().map(|row| {
        Ok::<_, std::convert::Infallible>(axum::body::Bytes::from(row))
    }));
    let mut response=Body::from_stream(stream).into_response();
    response.headers_mut().insert(header::CONTENT_TYPE,HeaderValue::from_static("text/csv; charset=utf-8"));
    Ok(response)
}

async fn list_webhooks(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult { read!(s, c, |tx, u| service::webhooks::list(tx, u, &org)) }
async fn create_webhook(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult { write!(s, c, |tx, u| service::webhooks::create(tx, u, &org, b)) }
async fn patch_webhook(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) -> ApiResult { write!(s, c, |tx, u| service::webhooks::patch(tx, u, &org, &id, b)) }
async fn delete_webhook(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult { write!(s, c, |tx, u| service::webhooks::delete(tx, u, &org, &id)) }
#[derive(Deserialize, Default)] struct DeliveryQ { limit: Option<i64> }
async fn webhook_deliveries(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, Q(q): Q<DeliveryQ>) -> ApiResult { read!(s, c, |tx, u| service::webhooks::deliveries(tx, u, &org, &id, q.limit)) }
async fn test_webhook(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult { write!(s, c, |tx, u| service::webhooks::test(tx, u, &org, &id)) }

#[derive(Deserialize, Default)] #[serde(rename_all = "camelCase")] struct AccessReviewQ { scope_kind: Option<String>, scope_id: Option<String> }
async fn list_access_reviews(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<AccessReviewQ>) -> ApiResult { read!(s, c, |tx, u| service::access_reviews::list(tx, u, &org, q.scope_kind.as_deref(), q.scope_id.as_deref())) }
async fn create_access_review(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult { write!(s, c, |tx, u| service::access_reviews::create(tx, u, &org, b)) }
async fn get_access_review(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult { read!(s, c, |tx, u| service::access_reviews::get(tx, u, &id)) }
async fn decide_access_review(State(s): State<PortalState>, Auth(c): Auth, Path((id, user)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) -> ApiResult { write!(s, c, |tx, u| service::access_reviews::decide(tx, u, &id, &user, b)) }
async fn close_access_review(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult { write!(s, c, |tx, u| service::access_reviews::close(tx, u, &id)) }

async fn get_sso(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let url = s.public_url.clone();
    read!(s, c, |tx, u| service::oidc::get_sso(tx, u, &org, url.as_deref()))
}

async fn put_sso(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    let url = s.public_url.clone();
    write!(s, c, |tx, u| service::oidc::put_sso(tx, u, &org, b, url.as_deref()))
}

async fn get_idp_mappings(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::idp::get_mappings(tx, u, &org))
}

async fn put_idp_mappings(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::idp::put_mappings(tx, u, &org, b))
}

async fn get_idp_grants(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::idp::grants(tx, u, &org))
}

async fn idp_preview(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    read!(s, c, |tx, u| service::idp::preview(tx, u, &org, b))
}

async fn idp_apply(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::idp::apply(tx, u, &org, b))
}

async fn idp_reconcile_group(State(s): State<PortalState>, Auth(c): Auth, Path((org, group)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::idp::reconcile_group(tx, u, &org, &group, b))
}

async fn oidc_start(State(s): State<PortalState>, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    let url = s.public_url.clone();
    Ok(Json(s.store.write(move |tx| service::oidc::start(tx, &org, b, url.as_deref())).await?))
}

async fn oidc_exchange(State(s): State<PortalState>, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    Ok(Json(s.store.write(move |tx| service::oidc::exchange(tx, &org, b)).await?))
}

// ---------------------------------------------------------------- devices, agent requests, overview

async fn org_devices(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| admin::org_devices(tx, u, &org))
}

async fn approve_device(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::set_device_status(
        tx, u, &org, &id, true
    ))
}

async fn revoke_device(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::set_device_status(
        tx, u, &org, &id, false
    ))
}

async fn create_agent_request(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<admin::AgentRequestIn>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::create_agent_request(tx, u, &org, b)
        .map(|r| json!({"request": r})))
}

async fn list_agent_requests(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(q): Q<StatusQ>,
) -> ApiResult {
    // write: expired requests are marked as such while listing
    write!(s, c, |tx, u| admin::list_agent_requests(
        tx,
        u,
        &org,
        q.status.as_deref()
    ))
}

async fn get_agent_request(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::get_agent_request(tx, u, &id))
}

async fn decide_agent_request(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<admin::AgentDecideIn>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::decide_agent_request(tx, u, &id, b)
        .map(|r| json!({"request": r})))
}

async fn overview(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| admin::overview(tx, u, &org))
}

async fn admin_orgs(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    read!(s, c, |tx, u| admin::admin_orgs(tx, u))
}

async fn admin_stats(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    read!(s, c, |tx, u| admin::admin_stats(tx, u))
}

/// The last backup, as written by the backup tool next to the database (`backup-report.json`: `{"takenAt": <ms>}`).
/// Recorded when it was taken and when the file last changed; a missing or unreadable file leaves the backup unknown.
async fn read_backup_evidence(s: &PortalState) {
    let Some(dir) = s.blobs.parent() else { return };
    let path = dir.join("backup-report.json");
    let Ok(text) = tokio::fs::read_to_string(&path).await else { return };
    let Some(taken) = serde_json::from_str::<Value>(&text).ok().and_then(|v| v["takenAt"].as_i64()) else { return };
    let seen = tokio::fs::metadata(&path).await.ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(taken);
    s.health().record_backup(taken, seen);
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HealthPolicyIn {
    backup_max_age_hours: i64,
}

async fn admin_health_policy(State(s): State<PortalState>, Auth(c): Auth, JsonIn(b): JsonIn<HealthPolicyIn>) -> ApiResult {
    write!(s, c, |tx, u| admin::set_backup_policy(tx, u, b.backup_max_age_hours))
}

/// A diagnostic report the operator can save and send for help. Never sent anywhere by the portal.
async fn admin_health_export(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    read_backup_evidence(&s).await;
    let board = s.health().clone();
    let closed = s.events().is_closed();
    let now = mini_contract::now_ms();
    read!(s, c, |tx, u| admin::health_export(tx, u, &board, closed, now))
}

async fn admin_health(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    read_backup_evidence(&s).await;
    let board = s.health().clone();
    let closed = s.events().is_closed();
    let now = mini_contract::now_ms();
    read!(s, c, |tx, u| admin::health_report(tx, u, &board, closed, now))
}

#[derive(Deserialize, Default)]
struct BlockIn {
    #[serde(default)]
    note: Option<String>,
}

async fn admin_block_version(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, v)): Path<(String, String)>,
    JsonIn(b): JsonIn<BlockIn>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::set_version_block(
        tx,
        u,
        &id,
        &v,
        true,
        b.note.as_deref()
    ))
}

async fn admin_unblock_version(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, v)): Path<(String, String)>,
    JsonIn(b): JsonIn<BlockIn>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::set_version_block(
        tx,
        u,
        &id,
        &v,
        false,
        b.note.as_deref()
    ))
}

// ---------------------------------------------------------------- team board

async fn ws_board(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    Q(f): Q<tasks::TaskFilter>,
) -> ApiResult {
    read!(s, c, |tx, u| tasks::get_board(
        tx,
        u,
        &ScopeRef::Workspace(ws),
        &f
    ))
}

async fn put_ws_board(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    JsonIn(b): JsonIn<tasks::ColumnsIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::put_columns(
        tx,
        u,
        &ScopeRef::Workspace(ws),
        b
    ))
}

async fn create_ws_task(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    JsonIn(b): JsonIn<tasks::TaskIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::create_task(
        tx,
        u,
        &ScopeRef::Workspace(ws),
        b
    ))
}

async fn project_board(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    Q(f): Q<tasks::TaskFilter>,
) -> ApiResult {
    read!(s, c, |tx, u| tasks::get_board(
        tx,
        u,
        &ScopeRef::Project(p),
        &f
    ))
}

async fn put_project_board(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    JsonIn(b): JsonIn<tasks::ColumnsIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::put_columns(
        tx,
        u,
        &ScopeRef::Project(p),
        b
    ))
}

async fn create_project_task(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<String>,
    JsonIn(b): JsonIn<tasks::TaskIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::create_task(
        tx,
        u,
        &ScopeRef::Project(p),
        b
    ))
}

async fn org_tasks(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(f): Q<tasks::TaskFilter>,
) -> ApiResult {
    read!(s, c, |tx, u| tasks::org_tasks(tx, u, &org, &f))
}

async fn get_task(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| tasks::get_task(tx, u, &id))
}

async fn patch_task(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<tasks::TaskPatch>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::update_task(tx, u, &id, b))
}

async fn request_task_approval(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<tasks::ApprovalIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::request_approval(tx, u, &id, b))
}

async fn decide_task_approval(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<tasks::ApprovalIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::decide_approval(tx, u, &id, b))
}

async fn reject_task_approval(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<tasks::ApprovalIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::reject_approval(tx, u, &id, b))
}

async fn delete_task(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::delete_task(tx, u, &id))
}

async fn move_task(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<tasks::MoveIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::move_task(tx, u, &id, b))
}

async fn add_task_dependency(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<tasks::DependencyIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::add_dependency(tx, u, &id, b))
}

async fn remove_task_dependency(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, dep_id)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::remove_dependency(tx, u, &id, &dep_id))
}

async fn get_decision(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::decisions::view(tx, u, &id))
}

async fn suggest_decision(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::decisions::VersionIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::decisions::suggest(tx, u, &id, b))
}

/// `POST /tasks/{id}/decision/versions/{n}/approve` or `.../decline`.
async fn decide_decision(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, n, verdict)): Path<(String, i64, String)>,
) -> ApiResult {
    let approve = match verdict.as_str() {
        "approve" => true,
        "decline" => false,
        _ => return Err(MiniError::not_found("Not found.").into()),
    };
    write!(s, c, |tx, u| service::decisions::decide(tx, u, &id, n, approve))
}

async fn record_decision_review(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::decisions::ReviewIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::decisions::record_review(tx, u, &id, b.kind, &b.id))
}

async fn task_decisions(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::decisions::for_work(tx, u, DecisionLinkKind::Task, &id))
}

/// The snapshot must belong to the org in the path; anything else is not found.
async fn snapshot_decisions(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
) -> ApiResult {
    read!(s, c, |tx, u| {
        let o = service::find_org(tx, &org)?;
        match tx.snapshot_by_id(&id)? {
            Some(sn) if sn.org_id == o.id => service::decisions::for_work(tx, u, DecisionLinkKind::Snapshot, &id),
            _ => Err(MiniError::not_found("Not found.")),
        }
    })
}

async fn list_task_comments(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| tasks::list_comments(tx, u, &id))
}

async fn add_task_comment(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<tasks::discussion::CommentInput>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::discussion::add(tx, u, &id, b))
}

async fn task_reaction(State(s): State<PortalState>, Auth(c): Auth, Path((id,comment)): Path<(String,String)>, JsonIn(b): JsonIn<tasks::discussion::ReactionInput>) -> ApiResult {
    write!(s,c,|tx,u| tasks::discussion::react(tx,u,&id,&comment,b))
}
async fn org_notifications(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s,c,|tx,u| tasks::discussion::inbox(tx,u,&org))
}
async fn read_notification(State(s): State<PortalState>, Auth(c): Auth, Path((org,id)): Path<(String,String)>) -> ApiResult {
    write!(s,c,|tx,u| tasks::discussion::mark_read(tx,u,&org,&id))
}

// ---------------------------------------------------------------- app configuration and board templates

#[derive(Deserialize, Default)]
struct ConfigQ {
    workspace: Option<String>,
    project: Option<String>,
}

async fn list_org_apps(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| appconfig::list_apps(tx, u, &org))
}

async fn get_app_config(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, app)): Path<(String, String)>,
    Q(q): Q<ConfigQ>,
) -> ApiResult {
    read!(s, c, |tx, u| appconfig::get_config(
        tx,
        u,
        &org,
        &app,
        q.workspace.as_deref(),
        q.project.as_deref()
    ))
}

async fn get_ws_app_config(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((ws, app)): Path<(String, String)>,
) -> ApiResult {
    read!(s, c, |tx, u| {
        let w = orgs::find_ws(tx, &ws)?;
        appconfig::get_config(tx, u, &w.org_id, &app, Some(&w.id), None)
    })
}

async fn get_project_app_config(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((p, app)): Path<(String, String)>,
) -> ApiResult {
    read!(s, c, |tx, u| {
        let p = orgs::find_project(tx, &p)?;
        appconfig::get_config(tx, u, &p.org_id, &app, Some(&p.workspace_id), Some(&p.id))
    })
}

async fn put_org_app_config(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, app)): Path<(String, String)>,
    JsonIn(b): JsonIn<appconfig::PutIn>,
) -> ApiResult {
    write!(s, c, |tx, u| appconfig::put_config(
        tx,
        u,
        &app,
        Level::Org,
        &org,
        b
    ))
}

async fn put_ws_app_config(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((ws, app)): Path<(String, String)>,
    JsonIn(b): JsonIn<appconfig::PutIn>,
) -> ApiResult {
    write!(s, c, |tx, u| appconfig::put_config(
        tx,
        u,
        &app,
        Level::Workspace,
        &ws,
        b
    ))
}

async fn put_project_app_config(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((p, app)): Path<(String, String)>,
    JsonIn(b): JsonIn<appconfig::PutIn>,
) -> ApiResult {
    write!(s, c, |tx, u| appconfig::put_config(
        tx,
        u,
        &app,
        Level::Project,
        &p,
        b
    ))
}

async fn list_board_templates(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| boardtpl::list_templates(tx, u, &org))
}

async fn save_board_template(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<boardtpl::SaveIn>,
) -> ApiResult {
    write!(s, c, |tx, u| boardtpl::save_template(tx, u, &org, b))
}

async fn delete_board_template(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| boardtpl::delete_template(tx, u, &org, &id))
}

async fn apply_board_template(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<boardtpl::ApplyIn>,
) -> ApiResult {
    write!(s, c, |tx, u| boardtpl::apply_template(tx, u, &org, &id, b))
}

// ---------------------------------------------------------------- real-time events

#[derive(Deserialize, Default)]
struct EventsQ {
    since: Option<u64>,
    limit: Option<usize>,
}

/// `GET /orgs/{org}/events`: `Accept: text/event-stream` opens a server-sent-events stream, anything else
/// gets the JSON poll (`?since=<seq>&limit=<n>`). Both only carry events the caller may see.
async fn org_events(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    headers: HeaderMap,
    Q(q): Q<EventsQ>,
) -> Result<Response, ApiError> {
    let user = c.user.clone();
    let org_id = s
        .store
        .read(move |tx| {
            let o = service::find_org(tx, &org)?;
            perm::require(tx, &user, Perm::ReadOrg, &Target::Org(o.id.clone()))?;
            Ok(o.id)
        })
        .await?;
    let hub = s.events().clone();
    if hub.is_closed() {
        return Err(ApiError(MiniError::new(
            ErrorCode::UpstreamError,
            "The portal is shutting down.",
        )));
    }
    let sse = headers
        .get(header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|a| a.contains("text/event-stream"));
    if sse {
        let last_event_id = headers
            .get("last-event-id")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.trim().parse::<u64>().ok());
        let token = bearer_token(&headers).unwrap_or_default();
        let stream = events::stream(
            s.store.clone(),
            c.user,
            org_id,
            token,
            q.since.or(last_event_id),
        )
        .await;
        return Ok(Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/event-stream; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-cache")
            .header("x-accel-buffering", "no")
            .body(Body::from_stream(stream))
            .map_err(|e| MiniError::internal(e.to_string()))?);
    }
    let Some(since) = q.since else {
        // No cursor: nothing to replay, just say where "now" is.
        return Ok(Json(json!({"events": [], "cursor": hub.head(&org_id), "head": hub.head(&org_id), "epoch": hub.epoch(), "resync": false, "hasMore": false})).into_response());
    };
    let v = events::poll(
        &s.store,
        c.user,
        org_id,
        since,
        q.limit.unwrap_or(events::DEFAULT_POLL_LIMIT),
    )
    .await?;
    Ok(Json(v).into_response())
}

// ---------------------------------------------------------------- collab rooms

use crate::service::collab;

#[derive(Deserialize, Default)]
struct CollabQ {
    since: Option<i64>,
}

async fn collab_load(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    Q(q): Q<CollabQ>,
) -> ApiResult {
    read!(s, c, |tx, u| collab::load(tx, u, &p, q.since))
}

async fn collab_ops(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<collab::OpsIn>,
) -> ApiResult {
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| collab::send(tx, &user, &p, b),
            |hub, (answer, event)| {
                if let Some(event) = event {
                    hub.publish_collab_ops(event);
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}

async fn collab_presence(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<Value>,
) -> ApiResult {
    let user = c.user;
    let event = s.store.read(move |tx| collab::presence(tx, &user, &p, b)).await?;
    s.events().publish_collab_presence(event);
    Ok(Json(json!({"ok": true})))
}

async fn collab_delete(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
) -> ApiResult {
    write!(s, c, |tx, u| collab::delete(tx, u, &p))
}

// ---------------------------------------------------------------- conversations and messages

use crate::service::messages;

async fn list_conversations(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<messages::ListQ>) -> ApiResult {
    read!(s, c, |tx, u| messages::list(tx, u, &org, q))
}

async fn create_conversation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<messages::ConversationIn>,
) -> ApiResult {
    let fed = s.federation().ctx();
    write!(s, c, |tx, u| messages::create(tx, u, &org, b, &fed))
}

async fn get_conversation(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    read!(s, c, |tx, u| messages::get(tx, u, &org, &id))
}

async fn conversation_messages(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    Q(q): Q<messages::HistoryQ>,
) -> ApiResult {
    read!(s, c, |tx, u| messages::history(tx, u, &org, &id, q))
}

async fn send_message(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<messages::MessageIn>,
) -> ApiResult {
    let user = c.user;
    let fed = s.federation().ctx();
    let inner = s.inner;
    let answer = s
        .store
        .write_after_commit(
            move |tx| messages::send(tx, &user, &org, &id, b, &fed),
            move |hub, (answer, event)| {
                if let Some(event) = event {
                    hub.publish_message_created(event);
                    inner.federation.wake();
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}

async fn read_conversation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<messages::ReadIn>,
) -> ApiResult {
    let fed = s.federation().ctx();
    write!(s, c, |tx, u| messages::mark_read(tx, u, &org, &id, b, &fed))
}

async fn conversation_members_change(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<messages::MembersIn>,
) -> ApiResult {
    let fed = s.federation().ctx();
    write!(s, c, |tx, u| messages::members(tx, u, &org, &id, b, &fed))
}

async fn mailbox(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<messages::MailboxQ>) -> ApiResult {
    let fed = s.federation().ctx();
    read!(s, c, |tx, u| messages::mailbox(tx, u, &org, q, &fed))
}

#[cfg(test)]
#[test]
fn a_full_write_queue_sheds_load_and_readiness_recovers() {
    use crate::collaboration_tests::common::start;
    use std::future::Future;
    use std::pin::pin;
    use std::task::Context;

    let portal = start();
    let state = portal.portal.as_ref().unwrap().state();
    assert_eq!(portal.get("/ready", "").0, 200);
    portal.rt.block_on(async {
        let (release, wait) = std::sync::mpsc::channel();
        let (entered, active) = tokio::sync::oneshot::channel();
        let mut blocker = pin!(state.store.write(move |_| {
            let _ = entered.send(());
            let _ = wait.recv();
            Ok(())
        }));
        let mut cx = Context::from_waker(futures_util::task::noop_waker_ref());
        assert!(blocker.as_mut().poll(&mut cx).is_pending());
        active.await.unwrap();
        let mut backlog: Vec<_> = (0..crate::store::WRITE_BACKLOG).map(|_| Box::pin(state.store.write(|_| Ok(())))).collect();
        for job in &mut backlog {
            assert!(job.as_mut().poll(&mut cx).is_pending());
        }

        let mut excess = pin!(state.store.write(|_| -> MiniResult<()> { panic!("rejected write ran") }));
        let std::task::Poll::Ready(Err(error)) = excess.as_mut().poll(&mut cx) else { panic!("queue accepted excess work") };
        let response = ApiError(error).into_response();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(response.headers()[axum::http::header::RETRY_AFTER], "1");
        assert_eq!(ready(State(state.clone())).await.0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(health().await.0["ok"], true);

        release.send(()).unwrap();
        blocker.await.unwrap();
        for job in backlog {
            job.await.unwrap();
        }
    });
    assert_eq!(portal.get("/ready", "").0, 200);
}

#[cfg(test)]
#[test]
fn cancelled_message_and_collab_handlers_still_publish_committed_events_in_order() {
    use crate::collaboration_tests::common::{start, world};
    use std::future::Future;
    use std::pin::pin;
    use std::task::Context;

    let p = start();
    let w = world(&p);
    let state = p.portal.as_ref().unwrap().state();
    let conversations = format!("/orgs/{}/conversations", w.org);
    let conversation = p.ok(p.post(
        &conversations,
        &w.op,
        json!({"kind": "channel", "title": "Engineering", "scope": {"kind": "workspace", "id": w.eng}}),
    ));
    let id = conversation["conversation"]["id"].as_str().unwrap();
    let messages = format!("{conversations}/{id}/messages");
    let room = collab::RoomPath {
        org: w.org.clone(),
        scope_kind: "workspace".into(),
        scope_id: w.eng.clone(),
        app_id: "dev.mini.teamboard".into(),
        room: "board".into(),
    };
    let room_url = format!(
        "/orgs/{}/collab/workspace/{}/dev.mini.teamboard/board",
        w.org, w.eng
    );
    let message = json!({"body": "queued message", "clientId": "cancelled"});
    let ops = json!({"ops": [{"op": "set", "id": "card", "value": 1, "ifSeq": 0}]});
    let head = state.events().head(&w.org);

    p.rt.block_on(async {
        let (caller, _) = state.store.authenticate_cached(&w.op).await.unwrap();
        let (release, wait) = std::sync::mpsc::channel();
        let mut blocker = pin!(state.store.write(move |_| {
            let _ = wait.recv();
            Ok(())
        }));
        let mut cx = Context::from_waker(futures_util::task::noop_waker_ref());
        assert!(blocker.as_mut().poll(&mut cx).is_pending());

        // Poll each handler once to queue its write behind the blocker, then drop its response future.
        assert!(pin!(send_message(
            State(state.clone()),
            Auth(caller.clone()),
            Path((w.org.clone(), id.to_owned())),
            JsonIn(serde_json::from_value(message.clone()).unwrap()),
        ))
        .poll(&mut cx)
        .is_pending());
        assert!(pin!(collab_ops(
            State(state.clone()),
            Auth(caller),
            Path(room),
            JsonIn(serde_json::from_value(ops.clone()).unwrap()),
        ))
        .poll(&mut cx)
        .is_pending());

        release.send(()).unwrap();
        // The writer drains the two queued mutations before it reaches this write.
        state.store.write(|_| Ok(())).await.unwrap();
    });

    let history = p.ok(p.get(&messages, &w.op));
    assert_eq!(history["messages"].as_array().unwrap().len(), 1);
    assert_eq!(history["messages"][0]["body"], "queued message");
    assert_eq!(p.ok(p.get(&room_url, &w.op))["entries"]["card"]["value"], 1);

    let feed = format!("/orgs/{}/events?since={head}", w.org);
    let committed = p.ok(p.get(&feed, &w.op));
    let events = committed["events"].as_array().unwrap();
    let kinds: Vec<_> = events
        .iter()
        .map(|event| event["type"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["message.created", "collab.ops"]);
    assert_eq!(events[0]["data"]["message"], history["messages"][0]);
    assert_eq!(events[1]["data"]["ops"][0]["value"], 1);

    assert_eq!(
        p.ok(p.post(&messages, &w.op, message))["message"],
        history["messages"][0]
    );
    let retry = p.ok(p.post(&format!("{room_url}/ops"), &w.op, ops));
    assert_eq!(retry["rejected"][0]["code"], "conflict");
    assert_eq!(p.ok(p.get(&feed, &w.op)), committed);
}

// ---------------------------------------------------------------- shared snapshots

async fn list_snapshots(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::snapshots::list(tx, u, &org))
}

async fn create_snapshot(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<service::snapshots::SnapshotIn>,
) -> ApiResult {
    let url = s.public_url.clone();
    write!(s, c, |tx, u| service::snapshots::create(
        tx,
        u,
        &org,
        b,
        url.as_deref()
    ))
}

async fn revoke_snapshot(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| service::snapshots::revoke(tx, u, &org, &id))
}

async fn pin_snapshot(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<service::snapshots::PinIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::snapshots::pin(tx, u, &org, &id, b))
}

async fn open_snapshot(
    State(s): State<PortalState>,
    MaybeAuth(c): MaybeAuth,
    Path(token): Path<String>,
) -> ApiResult {
    let user = c.map(|c| c.user);
    Ok(Json(
        s.store
            .read(move |tx| service::snapshots::open(tx, user.as_ref(), &token))
            .await?,
    ))
}

// ---------------------------------------------------------------- cross-team work orders

async fn list_work_orders(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::work_orders::list(tx, u, &ws))
}

async fn create_work_order(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    JsonIn(b): JsonIn<service::work_orders::WorkOrderIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::work_orders::create(tx, u, &ws, b))
}

async fn get_work_order(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::work_orders::get(tx, u, &id))
}

async fn step_work_order(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, step)): Path<(String, String)>,
    JsonIn(b): JsonIn<service::work_orders::StepIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::work_orders::step(tx, u, &id, &step, b))
}

// ---------------------------------------------------------------- boundary releases (two-team approval)

async fn list_boundary_releases(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::boundary_release::list(tx, u, &id))
}

async fn propose_boundary_release(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::boundary_release::ProposeIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::boundary_release::propose(tx, u, &id, b))
}

async fn get_boundary_release(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::boundary_release::get(tx, u, &id))
}

async fn step_boundary_release(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, step)): Path<(String, String)>,
    JsonIn(b): JsonIn<service::boundary_release::StepIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::boundary_release::step(tx, u, &id, &step, b))
}

// ---------------------------------------------------------------- evidence grants (an excerpt lent to one run)

async fn list_evidence_grants(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::evidence_grant::list(tx, u, &id))
}

async fn preview_evidence_grant(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::evidence_grant::GrantIn>,
) -> ApiResult {
    read!(s, c, |tx, u| service::evidence_grant::preview(tx, u, &id, b))
}

async fn create_evidence_grant(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::evidence_grant::GrantIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::evidence_grant::create(tx, u, &id, b))
}

async fn get_evidence_grant(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::evidence_grant::get(tx, u, &id))
}

async fn read_evidence_grant(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::evidence_grant::ReadIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::evidence_grant::read(tx, u, &id, b))
}

async fn revoke_evidence_grant(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::evidence_grant::RevokeIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::evidence_grant::revoke(tx, u, &id, b))
}

// ------------------------------------------------------------------- deliverables (contract, delivery, acceptance)

async fn get_deliverable(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::deliverable::get(tx, u, &id))
}

async fn step_deliverable(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, step)): Path<(String, String)>,
    JsonIn(b): JsonIn<service::deliverable::StepIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::deliverable::step(tx, u, &id, &step, b))
}

mod knowledge;
mod p32_document_review;
mod p34_check_digests;
mod p59_blocked_escalation;

// ---------------------------------------------------------------- run handoffs

/// Runs a handoff transition. A refusal comes back as `Ok(Err(..))` so its audit row commits; it is answered here.
macro_rules! handoff_write {
    ($state:expr, $caller:expr, |$tx:ident, $u:ident| $body:expr) => {{
        let user = $caller.user.clone();
        let outcome = $state
            .store
            .write(move |$tx| {
                let $u = &user;
                $body
            })
            .await?;
        Ok(Json(outcome?))
    }};
}

async fn list_handoffs(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
) -> ApiResult {
    read!(s, c, |tx, u| service::handoffs::list(tx, u, &org))
}

async fn offer_handoff(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<service::handoffs::OfferIn>,
) -> ApiResult {
    handoff_write!(s, c, |tx, u| service::handoffs::offer(tx, u, &org, b))
}

async fn get_handoff(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
) -> ApiResult {
    read!(s, c, |tx, u| service::handoffs::get(tx, u, &org, &id))
}

async fn accept_handoff(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<service::handoffs::AcceptIn>,
) -> ApiResult {
    handoff_write!(s, c, |tx, u| service::handoffs::accept(tx, u, &org, &id, b))
}

async fn decline_handoff(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<service::handoffs::CloseIn>,
) -> ApiResult {
    handoff_write!(s, c, |tx, u| service::handoffs::decline(tx, u, &org, &id, b))
}

async fn withdraw_handoff(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<service::handoffs::CloseIn>,
) -> ApiResult {
    handoff_write!(s, c, |tx, u| service::handoffs::withdraw(tx, u, &org, &id, b))
}
mod p39_external_review;
