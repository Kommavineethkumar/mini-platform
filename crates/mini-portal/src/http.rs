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
    /// Always-on separate budget for recovery; failed recovery cannot lock normal sign-in.
    pub recovery_limiter: RateLimiter,
    /// In-memory real-time remote relay hub (`/portal/v1/relay/*`, `/remote/*`).
    pub relay: crate::relay::RelayHub,
    /// Mail between orgs and portals (docs/design/company-and-federation.md § 3).
    pub federation: crate::federation::Federation,
    /// Where linked external reviews are read from (Prompt 39): a local simulator or nothing.
    pub review_provider: std::sync::RwLock<Option<Arc<dyn crate::service::external_review::ReviewProvider>>>,
    /// The organisation knowledge repositories: one sync job per organisation at a time.
    pub knowledge: Arc<crate::knowledge::jobs::Jobs>,
    /// Webhook inboxes: their bounds, and which have a drain waiting (`/me/webhook-inboxes`, `/hooks/{key}`).
    pub webhook_inbox: crate::service::webhook_inbox::Hub,
}

impl PortalState {
    /// Replaces the rate limits of the unauthenticated endpoints (and resets their counters). Tests use
    /// this for small, fast limits; operators use `MINI_PORTAL_RATE_LIMIT=off` / `MINI_PORTAL_TRUST_PROXY=1`.
    pub fn set_rate_limits(&self, limits: RateLimits) {
        self.inner.limiter.set_limits(limits);
    }

    /// Replaces the bounds of webhook inboxes (`service::webhook_inbox::Limits`). Tests use this for small ones.
    pub fn set_webhook_inbox_limits(&self, limits: crate::service::webhook_inbox::Limits) {
        self.inner.webhook_inbox.set_limits(limits);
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
            recovery_limiter: RateLimiter::new(RateLimits::default()),
            relay: Default::default(),
            federation: Default::default(),
            gateway_admission: Default::default(),
            review_provider: Default::default(),
            knowledge: Arc::new(crate::knowledge::jobs::Jobs::new(knowledge_root)),
            webhook_inbox: Default::default(),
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

#[cfg(debug_assertions)]
static FAST_KDF_FOR_TESTS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Opts integration tests into minimal Argon2id parameters (64 KiB, t=1, p=1) in debug builds.
/// Compiled out of release builds so production binaries always use full OWASP defaults.
#[cfg(debug_assertions)]
#[doc(hidden)]
pub fn enable_fast_kdf_for_tests() {
    FAST_KDF_FOR_TESTS.store(true, std::sync::atomic::Ordering::Relaxed);
}

#[cfg(debug_assertions)]
fn test_fast_argon2() -> Option<argon2::Argon2<'static>> {
    if cfg!(test)
        || FAST_KDF_FOR_TESTS.load(std::sync::atomic::Ordering::Relaxed)
        || std::env::var_os("MINI_PORTAL_TEST_FAST_KDF").is_some()
    {
        let params = argon2::Params::new(64, 1, 1, Some(32)).expect("valid test argon2 params");
        return Some(argon2::Argon2::new(
            argon2::Algorithm::Argon2id,
            argon2::Version::V0x13,
            params,
        ));
    }
    None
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
        #[cfg(debug_assertions)]
        let hasher = test_fast_argon2().unwrap_or_default();
        #[cfg(not(debug_assertions))]
        let hasher = argon2::Argon2::default();
        hasher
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
        .route("/auth/recover", post(recover).route_layer(middleware::from_fn_with_state(
            state.clone(), recovery_rate_limit,
        )))
        .route(
            "/auth/password",
            post(change_password).route_layer(middleware::from_fn_with_state(
                (state.clone(), Class::Login),
                rate_limit,
            )),
        )
        .route("/auth/logout", post(logout))
        .route("/me", get(me))
        .route("/me/sessions/revoke-others", post(revoke_other_sessions))
        .route("/me/devices", get(me_devices))
        .route("/me/devices/{id}/revoke", post(revoke_own_device))
        .route("/me/two-step", get(two_step_status))
        .route("/me/two-step/setup", post(two_step_setup).route_layer(middleware::from_fn_with_state((state.clone(), Class::Login), rate_limit)))
        .route("/me/two-step/confirm", post(two_step_confirm).route_layer(middleware::from_fn_with_state((state.clone(), Class::Login), rate_limit)))
        .route("/me/two-step/disable", post(two_step_disable).route_layer(middleware::from_fn_with_state((state.clone(), Class::Login), rate_limit)))
        .route("/me/two-step/recovery-codes", post(two_step_recovery_codes).route_layer(middleware::from_fn_with_state((state.clone(), Class::Login), rate_limit)))
        .route("/me/access-notices", get(my_access_notices))
        .route("/orgs", get(list_orgs).post(create_org))
        .route("/orgs/{org}", get(get_org).patch(patch_org))
        .route("/orgs/{org}/members", get(list_members))
        .route("/orgs/{org}/people", get(list_people))
        .route("/orgs/{org}/network", get(get_network))
        .route(
            "/orgs/{org}/members/{user}",
            get(get_member).patch(patch_member).delete(delete_member),
        )
        .route("/orgs/{org}/members/{user}/offboard", post(offboard_member))
        .route("/orgs/{org}/members/{user}/restore", post(restore_member))
        .route("/orgs/{org}/members/{user}/password-reset", post(member_password_reset).route_layer(middleware::from_fn_with_state((state.clone(), Class::Login), rate_limit)))
        .route("/orgs/{org}/invites", get(list_invites).post(create_invite))
        .route("/orgs/{org}/invites/operations/{operation}", get(get_invite_operation))
        .route("/orgs/{org}/invites/{id}/replacement", get(get_invite_replacement).post(replace_invite))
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
            "/projects/{p}/check-in-operations/{operation}",
            get(read_checkin_operation).post(write_checkin_operation),
        )
        .route(
            "/orgs/{org}/portfolios",
            get(list_portfolios).post(create_portfolio),
        )
        .route("/portfolios/{id}", get(read_portfolio))
        .route("/portfolios/{id}/goal-change-options", get(portfolio_goal_options))
        .route("/portfolios/{id}/goal-change-preview", post(preview_portfolio_goal_change).layer(DefaultBodyLimit::max(12288)))
        .route("/portfolios/{id}/goal-proposals", post(submit_portfolio_goal).layer(DefaultBodyLimit::max(12288)))
        .route("/portfolios/{id}/goal-proposals/{ws}/latest", get(read_latest_portfolio_goal_proposal))
        .route("/portfolios/{id}/goal-proposals/{ws}/{revision}/review-shares", get(portfolio_goal_review_status))
        .route("/portfolios/{id}/goal-proposals/{ws}/{revision}", get(read_portfolio_goal_proposal))
        .route("/portfolios/{id}/goal-proposals/{ws}/receipts/{request}", get(read_portfolio_goal_receipt))
        .route("/portfolios/{id}/goal-proposals/{ws}/{revision}/review-shares/{recipient}", get(preview_portfolio_goal_review_share).post(send_portfolio_goal_review_share))
        .route("/workspaces/{ws}/goal-reviews", get(list_received_goal_reviews))
        .route("/workspaces/{ws}/goal-reviews/{id}", get(read_received_goal_review))
        .route("/workspaces/{ws}/goal-reviews/{id}/acceptance-holds/{order}", get(preview_goal_acceptance_hold).post(place_goal_acceptance_hold))
        .route("/workspaces/{ws}/goal-reviews/{id}/acceptance-holds/{order}/receipts/{binding}", get(read_placed_goal_hold))
        .route("/work-orders/{order}/goal-acceptance-holds/{hold}", get(read_goal_hold_receipt).delete(release_goal_acceptance_hold))
        .route("/workspaces/{ws}/goal-reviews/{id}/decision", post(decide_received_goal_review).layer(DefaultBodyLimit::max(4096)))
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
        .route("/rollouts/{id}/promotion-receipt", get(read_rollout_promotion_receipt))
        .route("/rollouts/{id}/promotion-attempt", get(read_rollout_promotion_attempt).post(close_rollout_promotion_attempt))
        .route("/rollouts/{id}/{action}", post(change_rollout_stage))
        .route(
            "/orgs/{org}/templates",
            get(list_templates).post(create_template),
        )
        .route("/orgs/{org}/templates/effective", get(effective_template))
        .route("/orgs/{org}/templates/operations/{operation}", get(read_template_creation).post(write_template_creation))
        .route("/orgs/{org}/templates/operations/{operation}/close", post(close_template_creation))
        .route(
            "/templates/{id}",
            put(update_template).delete(delete_template),
        )
        .route("/templates/{id}/reviewed", put(update_reviewed_template).delete(delete_reviewed_template))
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
        .route("/orgs/{org}/joint-runs/{id}/reconcile-reviewed", post(reconcile_reviewed_joint_run))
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
        .route("/orgs/{org}/gateway/requests/{id}/estimate-review", get(gateway_estimate_review))
        .route("/orgs/{org}/gateway/requests/{id}/estimate-correction", get(gateway_estimate_correction).post(gateway_correct_estimate))
        .route("/orgs/{org}/gateway/requests/{id}/usage-review", get(gateway_usage_hold_review))
        .route("/orgs/{org}/gateway/requests/{id}/usage-release", get(gateway_usage_hold_release_receipt).post(gateway_release_usage_hold))
        .route("/orgs/{org}/gateway/requests/{id}/usage-booking", get(gateway_usage_hold_charge_receipt).post(gateway_book_usage_hold))
        .route("/orgs/{org}/gateway/requests/{id}/usage-review-closures/{revision}", get(gateway_usage_review_closure).post(gateway_close_usage_review))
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
        .route("/orgs/{org}/idp/apply-reviewed", post(idp_apply_reviewed))
        .route("/orgs/{org}/idp/apply-reviewed/{event}", get(idp_reviewed_apply_receipt))
        .route("/orgs/{org}/idp/prepare-reviewed", post(idp_prepare_reviewed))
        .route("/orgs/{org}/idp/prepare-reviewed/{event}", get(idp_prepared_status))
        .route("/orgs/{org}/idp/prepare-reviewed/{event}/close", post(idp_close_prepared))
        .route("/orgs/{org}/idp/commit-reviewed", post(idp_commit_reviewed))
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
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/notes-brief-initialize-v1",
            post(collab_notes_brief_initialize).layer(DefaultBodyLimit::max(4 * 1024 * 1024)),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/workshop-close",
            post(collab_workshop_close).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/workshop-ballot-receipt/{workshop}",
            get(collab_workshop_ballot_receipt),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/walkthrough-end",
            post(collab_walkthrough_end).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/walkthrough-share",
            post(collab_walkthrough_share).layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/walkthrough-share-receipt",
            get(collab_walkthrough_share_receipt),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/walkthrough-remove-guest",
            post(collab_walkthrough_remove_guest).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/walkthrough-invite-candidates",
            post(collab_walkthrough_invite_candidates).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/walkthrough-invite",
            post(collab_walkthrough_invite).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/walkthrough-presence",
            post(collab_walkthrough_presence).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            "/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/presence",
            post(collab_presence).layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route("/orgs/{org}/conversations", get(list_conversations).post(create_conversation))
        .route("/orgs/{org}/conversations/{id}", get(get_conversation))
        .route("/orgs/{org}/conversations/{id}/messages", get(conversation_messages).post(send_message))
        .route("/orgs/{org}/conversations/{id}/messages/receipts/{client_id}", get(conversation_message_receipt))
        .route("/orgs/{org}/conversations/{id}/read", post(read_conversation))
        .route("/orgs/{org}/conversations/{id}/members", post(conversation_members_change))
        .route("/projects/{pid}/playbooks", get(list_playbook_publications).post(publish_playbook_revision).layer(DefaultBodyLimit::max(144 * 1024)))
        .route("/projects/{pid}/playbooks/shared-action-options", get(list_playbook_shared_actions))
        .route("/projects/{pid}/playbooks/shared-action-options/{owner}/{revision}", get(preview_playbook_shared_action))
        .route("/projects/{pid}/playbooks/retired-by-me", get(list_my_retired_playbooks))
        .route("/projects/{pid}/playbooks/{publisher}/{id}/{revision}", get(get_playbook_revision).delete(retire_playbook_revision))
        .route("/projects/{pid}/playbooks/{publisher}/{id}/{revision}/fixture-preview", post(preview_playbook_fixture).layer(DefaultBodyLimit::max(4096)))
        .route("/projects/{pid}/playbooks/{publisher}/{id}/{revision}/fixture-rehearsal", post(run_playbook_fixture).layer(DefaultBodyLimit::max(4096)))
        .route("/projects/{pid}/playbooks/{publisher}/{id}/{revision}/fixture-receipts/{request}", get(read_playbook_fixture_receipt))
        .route("/projects/{pid}/playbooks/{publisher}/{id}/{revision}/retire-with-successor", post(retire_playbook_with_successor))
        .route("/projects/{pid}/playbooks/{publisher}/{id}/{revision}/successor-preview", post(preview_playbook_successor))
        .route("/projects/{pid}/playbooks/{publisher}/{id}/{revision}/withdraw-successor", post(withdraw_playbook_successor))
        .route(
            "/projects/{pid}/research-packets/{packet}",
            get(research_packet_history).post(publish_research_packet).layer(DefaultBodyLimit::max(4 * 1024 * 1024)),
        )
        .route(
            "/projects/{pid}/research-packets/{packet}/submissions/{submission}",
            get(research_packet_submission),
        )
        .route(
            "/projects/{pid}/research-packets/{packet}/submissions/{submission}/close",
            post(close_research_packet_submission).layer(DefaultBodyLimit::max(4096)),
        )
        .route(
            "/projects/{pid}/research-packets/{packet}/reservations",
            post(reserve_research_packet).layer(DefaultBodyLimit::max(4096)),
        )
        .route("/projects/{pid}/research-packets/{packet}/reservations/{prepare}", get(read_packet_preparation))
        .merge(agent_progress_routes())
        .route("/projects/{pid}/research-packets/{packet}/corrections",
            get(list_packet_corrections).post(create_packet_correction).layer(DefaultBodyLimit::max(4096)))
        .route("/projects/{pid}/research-packets/{packet}/correction-requests/{request}",
            get(read_packet_correction_receipt))
        .route("/projects/{pid}/research-packets/{packet}/corrections/{id}/response",
            get(read_packet_correction_response).post(respond_to_packet_correction).layer(DefaultBodyLimit::max(2048)))
        .route("/projects/{pid}/research-packets/{packet}/corrections/{id}/follow-up",
            get(read_packet_correction_follow_up).post(record_packet_correction_follow_up).layer(DefaultBodyLimit::max(2048)))
        .route("/projects/{pid}/research-packets/{packet}/corrections/{id}/follow-up/attempts/{attempt}",
            get(read_packet_correction_follow_up_attempt).post(close_packet_correction_follow_up_attempt).layer(DefaultBodyLimit::max(2048)))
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
        .route("/orgs/{org}/snapshot-storage", get(snapshot_storage))
        .route("/orgs/{org}/snapshots/{id}/pin", post(pin_snapshot))
        .route("/snapshots/{token}", get(open_snapshot))
        .route(
            "/projects/{project}/answer-shares/{attempt}",
            get(read_answer_share).post(share_answer),
        )
        .route("/orgs/{org}/handoffs", get(list_handoffs).post(offer_handoff))
        .route("/orgs/{org}/handoffs/{id}", get(get_handoff))
        .route("/orgs/{org}/handoffs/{id}/continuation", get(handoff_continuation))
        .route("/orgs/{org}/handoffs/{id}/continuation/prepare", post(prepare_handoff_continuation))
        .route("/orgs/{org}/handoffs/{id}/continuation/cancel", post(cancel_handoff_continuation))
        .route("/orgs/{org}/handoffs/{id}/continuation/close", post(close_handoff_continuation))
        .route("/orgs/{org}/handoffs/{id}/continuation/closed/{successor}", get(read_closed_handoff_continuation))
        .route("/orgs/{org}/handoffs/{id}/continuation/start", post(start_handoff_continuation))
        .route("/orgs/{org}/handoffs/{id}/continuation/finish", post(finish_handoff_continuation))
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
        .route("/workspaces/{ws}/shared-action-fixtures", get(list_shared_action_fixtures))
        .route("/workspaces/{ws}/shared-action-fixtures/management", get(manage_shared_action_fixtures))
        .route("/workspaces/{ws}/shared-action-fixtures/{revision}", post(publish_shared_action_fixture).delete(retire_shared_action_fixture))
        .route("/workspaces/{ws}/shared-action-fixtures/{owner}/{revision}", get(preview_shared_action_fixture))
        .route("/workspaces/{ws}/agent-services", get(list_agent_services).post(publish_agent_service))
        .route("/workspaces/{ws}/agent-services/{id}", put(revise_agent_service))
        .route("/workspaces/{ws}/agent-services/{id}/stewardship", get(read_service_transfer).post(offer_service_transfer))
        .route("/workspaces/{ws}/agent-services/{id}/stewardship/{offer}", get(read_service_transfer_receipt))
        .route("/workspaces/{ws}/agent-services/{id}/stewardship/{offer}/{action}", post(settle_service_transfer))
        .route("/workspaces/{ws}/agent-services/{id}/retire", post(retire_agent_service))
        .route("/workspaces/{ws}/agent-services/{id}/revisions/{revision}", get(open_agent_service))
        .route("/workspaces/{ws}/agent-services/{id}/revisions/{revision}/request", post(request_agent_service))
        .route("/workspaces/{ws}/agent-services/{id}/revisions/{revision}/receipt", get(agent_service_receipt))
        .route("/workspaces/{ws}/agent-services/{id}/revisions/{revision}/rehearsal-reviewers", get(service_rehearsal_reviewers))
        .route("/workspaces/{ws}/agent-services/{id}/revisions/{revision}/rehearsal-preview",
            post(preview_service_rehearsal).layer(DefaultBodyLimit::max(service::agent_services::rehearsals::MAX_PREVIEW_BYTES)))
        .route("/workspaces/{ws}/agent-services/{id}/revisions/{revision}/rehearsals",
            post(publish_service_rehearsal).layer(DefaultBodyLimit::max(service::agent_services::rehearsals::MAX_PREVIEW_BYTES)))
        .route("/workspaces/{ws}/agent-services/{id}/rehearsal-requests/{request}", get(service_rehearsal_receipt))
        .route("/workspaces/{ws}/agent-service-rehearsals", get(list_service_rehearsals))
        .route("/agent-service-rehearsals/{id}", get(read_service_rehearsal))
        .route("/agent-service-rehearsals/{id}/pilot-readiness", get(service_rehearsal_pilot_readiness))
        .route("/agent-service-rehearsals/{id}/pilot-plan-preview", get(service_rehearsal_pilot_plan_preview))
        .route("/agent-service-rehearsals/{id}/pilot-plan",
            get(read_service_pilot_plan).post(share_service_pilot_plan).layer(DefaultBodyLimit::max(1024)))
        .route("/agent-service-rehearsals/{id}/pilot-plan-decision",
            post(decide_service_pilot_plan).layer(DefaultBodyLimit::max(1024)))
        .route("/agent-service-rehearsals/{id}/decision",
            post(decide_service_rehearsal).layer(DefaultBodyLimit::max(1024)))
        .route("/workspaces/{ws}/work-orders", get(list_work_orders).post(create_work_order))
        .route("/work-orders/{id}", get(get_work_order))
        .route("/work-orders/{id}/fixture-dispatch-preview", post(preview_work_order_fixture_dispatch).layer(DefaultBodyLimit::max(4096)))
        .route("/work-orders/{id}/fixture-dispatch", post(confirm_work_order_fixture_dispatch).layer(DefaultBodyLimit::max(4096)))
        .route("/work-orders/{id}/fixture-dispatch/receipts/{request}", get(work_order_fixture_dispatch_receipt))
        .route("/work-orders/{id}/fixture-dispatch/pool-choices", get(work_order_fixture_pool_choices))
        .route("/work-orders/{id}/fixture-dispatch/controls/{action}/preview", get(preview_work_order_fixture_control))
        .route("/work-orders/{id}/fixture-dispatch/controls/{action}", post(confirm_work_order_fixture_control).layer(DefaultBodyLimit::max(4096)))
        .route("/work-orders/{id}/fixture-dispatch/control-receipts/{request}", get(work_order_fixture_control_receipt))
        .route("/work-orders/{id}/fixture-dispatch/re-review/preview", get(preview_work_order_fixture_renewal))
        .route("/work-orders/{id}/fixture-dispatch/re-review/goal-choice", get(work_order_fixture_replacement_goal_choice))
        .route("/work-orders/{id}/fixture-dispatch/re-review/goal-preview", post(preview_work_order_fixture_replacement_goal).layer(DefaultBodyLimit::max(1024)))
        .route("/work-orders/{id}/fixture-dispatch/re-review/goal", post(confirm_work_order_fixture_replacement_goal).layer(DefaultBodyLimit::max(4096)))
        .route("/work-orders/{id}/fixture-dispatch/re-review", post(confirm_work_order_fixture_renewal).layer(DefaultBodyLimit::max(4096)))
        .route("/work-orders/{id}/fixture-dispatch/re-review/receipts/{request}", get(work_order_fixture_renewal_receipt))
        .route("/work-orders/{id}/fixture-dispatch/shared-result", get(read_work_order_fixture_result).post(publish_work_order_fixture_result).layer(DefaultBodyLimit::max(4096)))
        .route("/work-orders/{id}/fixture-dispatch/shared-result/preview", get(preview_work_order_fixture_result))
        .route("/work-orders/{id}/fixture-dispatch/shared-result/receipts/{request}", get(work_order_fixture_result_receipt))
        .route("/work-orders/{id}/timeline", get(get_work_order_timeline))
        .route("/work-orders/{id}/assignment-preflight", get(work_order_assignment_preflight))
        .route("/work-orders/{id}/assignment-nominees", get(work_order_assignment_nominees))
        .route("/work-orders/{id}/assignment-offers", post(confirm_work_order_assignment_offer).layer(DefaultBodyLimit::max(1024)))
        .route("/work-orders/{id}/assignment-offers/{offer}", get(read_work_order_assignment_offer))
        .route("/work-orders/{id}/assignment-offers/{offer}/accept", post(accept_work_order_assignment_offer).layer(DefaultBodyLimit::max(1024)))
        .route("/work-orders/{id}/assignment-offers/{offer}/dismiss", post(dismiss_work_order_assignment_offer).layer(DefaultBodyLimit::max(1024)))
        .route("/work-orders/{id}/assignment-offers/receipts/{request}", get(read_work_order_assignment_offer_receipt))
        .route("/work-orders/{id}/{step}", post(step_work_order))
        .route("/work-orders/{id}/releases", get(list_boundary_releases).post(propose_boundary_release))
        .route("/boundary-releases/{id}", get(get_boundary_release))
        .route("/boundary-releases/{id}/{step}", post(step_boundary_release))
        .route("/work-orders/{id}/evidence-grants", get(list_evidence_grants).post(create_evidence_grant))
        .route("/work-orders/{id}/evidence-lifecycle", get(evidence_grant_lifecycle))
        .route("/work-orders/{id}/evidence-grants/preview", post(preview_evidence_grant))
        .route("/evidence-grants/{id}", get(get_evidence_grant))
        .route("/evidence-grants/{id}/read", post(read_evidence_grant))
        .route("/evidence-grants/{id}/revoke", post(revoke_evidence_grant))
        .route("/work-orders/{id}/recommendation-comparison", get(compare_recommendations).post(decide_recommendations))
        .route("/work-orders/{id}/recommendation-comparison/evidence", get(check_recommendation_evidence))
        .route("/work-orders/{id}/recommendation-comparison/summary-preview", get(preview_recommendation_summary))
        .route("/work-orders/{id}/recommendation-comparison/summary", post(publish_recommendation_summary))
        .route("/work-orders/{id}/recommendation-summary", get(read_recommendation_summary))
        .route("/work-orders/{id}/deliverable", get(get_deliverable))
        .route("/work-orders/{id}/deliverable/submission-context", get(deliverable_submission_context))
        .route("/work-orders/{id}/deliverable/evidence-options", get(delivery_evidence_options))
        .route("/work-orders/{id}/deliverable/submit-preview", post(preview_deliverable_submission).layer(DefaultBodyLimit::max(96 * 1024)))
        .route("/work-orders/{id}/deliverable/submit-reviewed", post(submit_reviewed_delivery).layer(DefaultBodyLimit::max(96 * 1024)))
        .route("/work-orders/{id}/deliverable/submissions/{binding}", get(deliverable_submission_receipt))
        .route("/work-orders/{id}/deliverable/revisions/{revision}", get(get_deliverable_revision))
        .route("/work-orders/{id}/deliverable/revisions/{revision}/decision", post(review_deliverable_revision).layer(DefaultBodyLimit::max(16 * 1024)))
        .route("/work-orders/{id}/verification-checkpoints", get(list_verification_checkpoints).post(propose_verification_checkpoint))
        .route("/work-orders/{id}/verification-checkpoints/requests/{request}", get(read_verification_proposal_receipt))
        .route("/work-orders/{id}/verification-checkpoints/{checkpoint}", get(read_verification_checkpoint))
        .route("/work-orders/{id}/verification-checkpoints/{checkpoint}/approve", post(approve_verification_checkpoint))
        .route("/work-orders/{id}/deliverable/{step}", post(step_deliverable))
        .route("/workspaces/{ws}/board", get(ws_board).put(put_ws_board))
        .route("/workspaces/{ws}/tasks", post(create_ws_task))
        .route("/workspaces/{ws}/workshop-publication", post(publish_ws_workshop))
        .route("/workspaces/{ws}/workshop-publication/{key}", get(read_ws_workshop_receipt))
        .route(
            "/projects/{p}/board",
            get(project_board).put(put_project_board),
        )
        .route("/projects/{p}/tasks", post(create_project_task))
        .route("/projects/{p}/workshop-publication", post(publish_project_workshop))
        .route("/projects/{p}/workshop-publication/{key}", get(read_project_workshop_receipt))
        .route("/orgs/{org}/tasks", get(org_tasks))
        .route(
            "/tasks/{id}",
            get(get_task).patch(patch_task).delete(delete_task),
        )
        .route("/tasks/{id}/deletion-review", get(preview_task_delete).post(delete_reviewed_task))
        .route("/tasks/{id}/edit-proposals", get(list_task_text_proposals).post(propose_task_text))
        .route("/tasks/{id}/edit-proposals/preview", post(preview_task_text))
        .route("/tasks/{id}/edit-proposals/apply", post(apply_task_text))
        .route("/tasks/{id}/edit-proposals/apply-receipts/{request}", get(get_task_merge_receipt))
        .route("/tasks/{id}/move", post(move_task))
        .route("/tasks/{id}/completion-receipt", get(task_completion_receipt))
        .route("/tasks/{id}/assigned-agent/preflight", post(assigned_agent_preflight))
        .route("/tasks/{id}/assigned-agent/review-plan", get(read_assigned_agent_plan_for_review))
        .route("/tasks/{id}/assigned-agent/review-plan/{result}/sign-off", get(read_assigned_plan_signoff).post(sign_off_assigned_plan))
        .route("/tasks/{id}/assigned-agent/review-plan/{result}/request-changes", get(read_assigned_plan_changes).post(request_assigned_plan_changes))
        .route("/tasks/{id}/assigned-agent/review-plan/{result}/published-revision", get(read_published_assigned_revision))
        .route("/tasks/{id}/assigned-agent/review-plan/{result}/published-revision/{draft}/decision", get(read_assigned_revision_decision).post(decide_assigned_revision))
        .route("/tasks/{id}/assigned-agent/admissions", post(start_assigned_agent))
        .route("/tasks/{id}/assigned-agent/admissions/{operation}", get(read_assigned_agent_admission))
        .route("/tasks/{id}/assigned-agent/admissions/{operation}/result", get(read_assigned_agent_result).post(save_assigned_agent_result))
        .route("/tasks/{id}/assigned-agent/admissions/{operation}/revision-draft", get(read_assigned_plan_revision).post(save_assigned_plan_revision))
        .route("/tasks/{id}/assigned-agent/admissions/{operation}/revision-publication", get(read_assigned_revision_publication).post(publish_assigned_revision))
        .route("/tasks/{id}/assigned-agent/admissions/{operation}/revision-preview", post(preview_assigned_plan_revision))
        .route("/tasks/{id}/assigned-agent/admissions/{operation}/successor-preview", post(preview_assigned_plan_successor))
        .route("/tasks/{id}/assigned-agent/admissions/{operation}/successor-drafts/{parent}",
               get(read_assigned_plan_successor_draft).post(save_assigned_plan_successor_draft))
        .route("/tasks/{id}/assigned-agent/admissions/{operation}/successor-drafts/{parent}/publication",
               get(read_assigned_plan_successor_publication).post(publish_assigned_plan_successor))
        .route("/tasks/{id}/assigned-agent/review-plan/{result}/published-revision/{parent}/successor",
               get(read_published_assigned_successor))
        .route("/tasks/{id}/assigned-agent/review-plan/{result}/published-revision/{parent}/successor/{child}/decision",
               get(read_assigned_plan_successor_decision).post(decide_assigned_plan_successor))
        .route("/tasks/{id}/assigned-agent/admissions/{operation}/review-preview", post(preview_assigned_agent_review))
        .route("/tasks/{id}/assigned-agent/admissions/{operation}/review", get(read_assigned_agent_review_receipt).post(publish_assigned_agent_review))
        .route("/tasks/{id}/review-coverage", get(read_review_coverage).post(offer_review_coverage))
        .route("/tasks/{id}/review-coverage/{offer}", get(read_exact_review_coverage))
        .route("/tasks/{id}/review-coverage/requests/{request}", get(read_review_coverage_request))
        .route("/tasks/{id}/review-coverage/{offer}/decision", post(decide_review_coverage))
        .route("/tasks/{id}/review-coverage/{offer}/accept", post(accept_review_coverage))
        .route("/tasks/{id}/work", get(get_task_work).post(post_task_work))
        .route("/tasks/{id}/work/renew", post(renew_task_work))
        .route("/tasks/{id}/work/decline-report", post(decline_task_report))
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
        .route("/orgs/{org}/notifications/{id}/assigned-plan-change", get(open_assigned_plan_change))
        .route("/orgs/{org}/notifications/{id}/assigned-plan-revision", get(open_assigned_plan_revision))
        .route("/orgs/{org}/notifications/{id}/assigned-plan-outcome", get(open_assigned_plan_outcome))
        .route("/orgs/{org}/notifications/{id}/assigned-plan-successor", get(open_assigned_plan_successor))
        .route("/orgs/{org}/notifications/{id}/assigned-plan-successor-outcome", get(open_assigned_plan_successor_outcome))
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
        .route("/admin/health/restore-proof", post(admin_record_restore_proof).layer(DefaultBodyLimit::max(4096)))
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
        .merge(workspace_access::routes())
        .merge(project_access_request::routes())
        .merge(p32_document_review::routes())
        .merge(knowledge::routes())
        .merge(webhook_inbox::routes(&state))
        .merge(crate::federation::share::api())
        .merge(crate::federation::partner_orders::api())
        .fallback(not_found);

    Router::new()
        .route("/", get(crate::relay::landing))
        .route("/invite/{token}", get(crate::invite_page::landing)
            .route_layer(middleware::from_fn_with_state((state.clone(), Class::InvitePreview), rate_limit))
            .layer(middleware::map_response(crate::invite_page::private_response)))
        .route("/invite/assets/app.js", get(crate::invite_page::script))
        .nest("/portal/v1", api)
        .merge(crate::relay::ui_routes())
        .merge(crate::review_page::routes())
        .merge(crate::federation::routes::peer())
        .merge(crate::federation::share::peer())
        .merge(crate::federation::partner_orders::peer())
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

/// Keep recovery throttled independently of ordinary sign-in, even when sign-in throttling is disabled.
async fn recovery_rate_limit(
    axum::extract::State(s): axum::extract::State<PortalState>, req: Request, next: Next,
) -> Response {
    let client = client_key(&req, s.inner.limiter.trust_proxy());
    if let Err(limited) = s.inner.recovery_limiter.check(Class::Login, &client) {
        return limited.into_response();
    }
    next.run(req).await
}

/// The client address: the peer, or the last `X-Forwarded-For` entry when a trusted proxy sets it.
pub(crate) fn client_key(req: &Request, trust_proxy: bool) -> String {
    client_key_of(req.headers(), req.extensions(), trust_proxy)
}

/// [`client_key`] from the parts of a request, for an extractor that never holds the whole request.
pub(crate) fn client_key_of(headers: &HeaderMap, extensions: &axum::http::Extensions, trust_proxy: bool) -> String {
    if trust_proxy {
        if let Some(last) = headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.rsplit(',').next())
            .map(str::trim)
            .filter(|v| !v.is_empty())
        {
            return last.to_string();
        }
    }
    extensions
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
    #[serde(default)]
    device: Option<service::DeviceIn>,
}

async fn register(State(s): State<PortalState>, JsonIn(b): JsonIn<RegisterIn>) -> ApiResult {
    let hash = hash_password(b.password).await?;
    let closed = !s.self_serve;
    let (user, token, accepted, device) = s
        .store
        .write(move |tx| {
            service::register_with_setup_and_device(
                tx,
                &service::Signup {
                    email: &b.email,
                    name: &b.name,
                    password_hash: &hash,
                    invite_token: b.invite_token.as_deref(),
                },
                closed,
                service::SetupGate::Code(b.setup_code.as_deref()),
                b.device,
            )
        })
        .await?;
    Ok(Json(
        json!({"token": token, "user": user, "invite": accepted, "device": device}),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecoverIn { email: String, code: String, password: String }

async fn recover(State(s): State<PortalState>, JsonIn(b): JsonIn<RecoverIn>) -> Response {
    let account = b.email.trim().to_ascii_lowercase();
    let limiter = &s.inner.recovery_limiter;
    if let Err(limited) = limiter.login_allowed(&account) { return limited.into_response(); }
    // Reject malformed credentials and wrong codes before consuming an Argon2 worker.
    if account.len() > 254 || account.is_empty() || b.code.len() > 128 ||
        b.code.chars().filter(|c| c.is_ascii_alphanumeric()).count() != 25 {
        limiter.login_failed(&account);
        return ApiError(crate::recovery::invalid()).into_response();
    }
    let key = account.clone();
    let code = b.code.clone();
    match s.store.read(move |tx| crate::recovery::validate(tx, &key, &code)).await {
        Ok(()) => {}
        Err(e) => { limiter.login_failed(&account); return ApiError(e).into_response(); }
    }
    let hash = match hash_password(b.password).await { Ok(h) => h, Err(e) => return ApiError(e).into_response() };
    let key = account.clone();
    let result = s.store.write(move |tx| crate::recovery::redeem(tx, &key, &b.code, &hash)).await;
    match result {
        Ok(()) => { limiter.login_succeeded(&account); Json(json!({"ok": true})).into_response() }
        Err(e) => { limiter.login_failed(&account); ApiError(e).into_response() }
    }
}

#[derive(Deserialize)]
struct LoginIn {
    email: String,
    password: String,
    #[serde(default)]
    device: Option<DeviceIn>,
    /// The second step, for an account with two-step sign-in: a code from the authenticator app, or a recovery code.
    #[serde(default)]
    code: Option<String>,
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
            // "Now enter your code" is the right password and no guess at the code: it spends nothing, and it does not
            // clear earlier failures either. A wrong code is a failed sign-in like a wrong password.
            let asks_for_code = e.0.detail.as_ref().is_some_and(|d| d["code"] == "two_step_required");
            if e.0.code == ErrorCode::Unauthenticated && !asks_for_code {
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
    if !verify_password(b.password, hash.clone()).await? {
        return Err(bad());
    }
    let device = b.device;
    let code = b.code;
    let (user, token, device) = s
        .store
        .write(move |tx| {
            // Password may have been reset while Argon2 verification was running.
            let current = tx.user_by_email(&user.email)?;
            if !current.as_ref().is_some_and(|(u, h)| u.id == user.id && h == &hash) {
                return Err(MiniError::new(ErrorCode::Unauthenticated, "Email or password is incorrect."));
            }
            // The second step is judged in the same write that makes the session, so one code makes one session.
            let proof = crate::two_step::check_at_sign_in(tx, &user.id, code.as_deref())?;
            let (token, device) = service::create_session(tx, &user, device)?;
            let mut detail = json!({"deviceId": device.as_ref().map(|d| d.id.clone())});
            if let Some(proof) = proof {
                detail["twoStep"] = json!(if proof == crate::two_step::Proof::App { "app" } else { "recovery_code" });
            }
            service::audit(
                tx,
                None,
                Some(&user),
                "auth.login",
                "user",
                &user.id,
                detail,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangePasswordIn {
    current_password: String,
    new_password: String,
}

/// `POST /auth/password`: change the signed-in account's password. The current password is checked
/// against the same per-account failure budget as `login`; other sessions are signed out.
async fn change_password(
    State(s): State<PortalState>,
    Auth(c): Auth,
    JsonIn(b): JsonIn<ChangePasswordIn>,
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
    let Some((_, current)) = found else {
        return ApiError(MiniError::new(ErrorCode::Unauthenticated, "Sign in to continue.")).into_response();
    };
    match verify_password(b.current_password, current).await {
        Ok(true) => s.inner.limiter.login_succeeded(&account),
        Ok(false) => {
            s.inner.limiter.login_failed(&account);
            return ApiError(MiniError::new(
                ErrorCode::Unauthenticated,
                "Your current password is incorrect.",
            ))
            .into_response();
        }
        Err(e) => return ApiError(e).into_response(),
    }
    let hash = match hash_password(b.new_password).await {
        Ok(h) => h,
        Err(e) => return ApiError(e).into_response(),
    };
    match s.store.write(move |tx| service::change_password(tx, &c, &hash)).await {
        Ok(v) => Json(v).into_response(),
        Err(e) => ApiError(e).into_response(),
    }
}

/// The caller of a request, looked up again inside the write that acts for them. The extractor may answer from the
/// auth cache; a session that expired or was signed out since then must not change a password or end other sessions.
fn caller_in_tx(tx: &mut dyn crate::store::Tx, raw: &str, expected: &Caller) -> MiniResult<Caller> {
    let (caller, _) = service::authenticate(tx, raw)?;
    if caller.user.id != expected.user.id || caller.token_id != expected.token_id {
        return Err(MiniError::new(ErrorCode::Unauthenticated, "Sign in again: your session is missing or expired."));
    }
    if caller.device_pending() {
        return Err(caller.pending_error());
    }
    Ok(caller)
}

/// `POST /me/sessions/revoke-others`: signs out every other session of the caller and keeps the one asking.
async fn revoke_other_sessions(State(s): State<PortalState>, Auth(c): Auth, headers: HeaderMap) -> ApiResult {
    let raw = bearer_token(&headers).unwrap_or_default();
    let revoked = s
        .store
        .write(move |tx| {
            let caller = caller_in_tx(tx, &raw, &c)?;
            crate::recovery::revoke_other_sessions(tx, &caller)
        })
        .await?;
    Ok(Json(json!({"ok": true, "sessionsRevoked": revoked})))
}

/// `POST /me/devices/{id}/revoke`: the caller signs one of their own other devices out.
async fn revoke_own_device(State(s): State<PortalState>, Auth(c): Auth, headers: HeaderMap, Path(id): Path<String>) -> ApiResult {
    let raw = bearer_token(&headers).unwrap_or_default();
    let v = s
        .store
        .write(move |tx| {
            let caller = caller_in_tx(tx, &raw, &c)?;
            crate::recovery::revoke_own_device(tx, &caller, &id)
        })
        .await?;
    Ok(Json(v))
}

async fn two_step_status(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    let email = c.user.email.clone();
    let id = c.user.id.clone();
    let v = s
        .store
        .read(move |tx| {
            let mut v = crate::two_step::status(tx, &id)?;
            // Two-step sign-in guards the local password. An account that signs in with an identity provider has none.
            v["available"] = json!(tx.user_by_email(&email)?.is_some_and(|(_, h)| h.starts_with("$argon2")));
            Ok(v)
        })
        .await?;
    Ok(Json(v))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TwoStepIn {
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    code: Option<String>,
}

#[derive(Clone, Copy, PartialEq)]
enum TwoStepOp {
    Setup,
    Confirm,
    Disable,
    RecoveryCodes,
}

/// The four two-step writes share one shape: the account's sign-in failure budget is checked first, a wrong password
/// or a wrong code spends it (so none of them guesses faster than `login`), and the write itself looks the session
/// up again. Neither the password nor a code nor the secret is logged or audited.
async fn two_step_write(s: PortalState, c: Caller, headers: HeaderMap, b: TwoStepIn, op: TwoStepOp) -> Response {
    let account = c.user.email.trim().to_ascii_lowercase();
    if let Err(limited) = s.inner.limiter.login_allowed(&account) {
        return limited.into_response();
    }
    match two_step_write_inner(&s, c, bearer_token(&headers).unwrap_or_default(), b, op).await {
        Ok(v) => {
            s.inner.limiter.login_succeeded(&account);
            Json(v).into_response()
        }
        Err(e) => {
            if e.detail.as_ref().is_some_and(|d| d["code"] == "wrong_password" || d["code"] == "two_step_invalid") {
                s.inner.limiter.login_failed(&account);
            }
            ApiError(e).into_response()
        }
    }
}

async fn two_step_write_inner(s: &PortalState, c: Caller, raw: String, b: TwoStepIn, op: TwoStepOp) -> MiniResult<Value> {
    let need = |field: &str, what: &str| MiniError::invalid(format!("{what} is required.")).with_detail(json!({"field": field}));
    let code = match op {
        TwoStepOp::Setup => String::new(),
        _ => b.code.filter(|c| !c.trim().is_empty() && c.len() <= 64).ok_or_else(|| need("code", "The code"))?,
    };
    // Everything but confirming a code the person was just shown asks for the password again.
    if op != TwoStepOp::Confirm {
        let password = b.password.filter(|p| !p.is_empty()).ok_or_else(|| need("password", "Your password"))?;
        let email = c.user.email.clone();
        let user_id = c.user.id.clone();
        let stored = s.store.read(move |tx| tx.user_by_email(&email)).await?;
        let Some((_, hash)) = stored.filter(|(u, _)| u.id == user_id) else {
            return Err(MiniError::new(ErrorCode::Unauthenticated, "Sign in to continue."));
        };
        if !hash.starts_with("$argon2") {
            return Err(MiniError::invalid("This account has no local password. Two-step sign-in is set up with your identity provider.")
                .with_detail(json!({"code": "no_local_password"})));
        }
        if !verify_password(password, hash).await? {
            return Err(MiniError::forbidden("The password is not right.").with_detail(json!({"code": "wrong_password", "field": "password"})));
        }
    }
    s.store
        .write(move |tx| {
            let caller = caller_in_tx(tx, &raw, &c)?;
            match op {
                TwoStepOp::Setup => crate::two_step::setup(tx, &caller),
                TwoStepOp::Confirm => crate::two_step::confirm(tx, &caller, &code),
                TwoStepOp::Disable => crate::two_step::disable(tx, &caller, &code),
                TwoStepOp::RecoveryCodes => crate::two_step::new_recovery_codes(tx, &caller, &code),
            }
        })
        .await
}

/// `POST /me/two-step/setup {password}`: a new authenticator secret, shown this once and not in use until confirmed.
async fn two_step_setup(State(s): State<PortalState>, Auth(c): Auth, headers: HeaderMap, JsonIn(b): JsonIn<TwoStepIn>) -> Response {
    two_step_write(s, c, headers, b, TwoStepOp::Setup).await
}

/// `POST /me/two-step/confirm {code}`: turns two-step sign-in on and returns the recovery codes, this once.
async fn two_step_confirm(State(s): State<PortalState>, Auth(c): Auth, headers: HeaderMap, JsonIn(b): JsonIn<TwoStepIn>) -> Response {
    two_step_write(s, c, headers, b, TwoStepOp::Confirm).await
}

/// `POST /me/two-step/disable {password, code}`: turns two-step sign-in off.
async fn two_step_disable(State(s): State<PortalState>, Auth(c): Auth, headers: HeaderMap, JsonIn(b): JsonIn<TwoStepIn>) -> Response {
    two_step_write(s, c, headers, b, TwoStepOp::Disable).await
}

/// `POST /me/two-step/recovery-codes {password, code}`: replaces the recovery codes with a new set.
async fn two_step_recovery_codes(State(s): State<PortalState>, Auth(c): Auth, headers: HeaderMap, JsonIn(b): JsonIn<TwoStepIn>) -> Response {
    two_step_write(s, c, headers, b, TwoStepOp::RecoveryCodes).await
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
    // `current`: the device this session belongs to, so a client can say "this computer" without guessing by name.
    let current = c.device_id.clone();
    let mut v = s.store.read(move |tx| service::my_devices(tx, &c.user)).await?;
    v["current"] = json!(current);
    Ok(Json(v))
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

async fn get_member(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, user_id)): Path<(String, String)>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::get_member(tx, u, &org, &user_id))
}

async fn list_members(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Q(q): Q<orgs::MembersQuery>,
) -> ApiResult {
    read!(s, c, |tx, u| orgs::list_members(tx, u, &org, &q))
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

async fn restore_member(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, user)): Path<(String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| orgs::restore_member(tx, u, &org, &user))
}

/// `POST /orgs/{org}/members/{user}/password-reset {password, code?}`. The code this returns ends in a new password
/// and no two-step sign-in for the member, so a signed-in session is not enough to get one: the owner types their own
/// password again, and their two-step code if they have it on. It follows the `/me/two-step` writes: the owner's
/// sign-in failure budget is checked first and a wrong password or code spends it, and the write looks the session up
/// again. Who may not issue a code at all is told so before a password is asked for.
async fn member_password_reset(
    State(s): State<PortalState>,
    Auth(c): Auth,
    headers: HeaderMap,
    Path((org, user)): Path<(String, String)>,
    body: axum::body::Bytes,
) -> Response {
    // A request without a body is answered like one without a password, not as malformed JSON.
    let b = if body.iter().all(u8::is_ascii_whitespace) {
        TwoStepIn { password: None, code: None }
    } else {
        match serde_json::from_slice::<TwoStepIn>(&body) {
            Ok(b) => b,
            Err(e) => return ApiError(MiniError::invalid(format!("The request body is not valid JSON: {e}"))).into_response(),
        }
    };
    let account = c.user.email.trim().to_ascii_lowercase();
    if let Err(limited) = s.inner.limiter.login_allowed(&account) {
        return limited.into_response();
    }
    match member_password_reset_inner(&s, c, bearer_token(&headers).unwrap_or_default(), org, user, b).await {
        Ok(v) => {
            s.inner.limiter.login_succeeded(&account);
            Json(v).into_response()
        }
        Err(e) => {
            if e.detail.as_ref().is_some_and(|d| d["code"] == "wrong_password" || d["code"] == "two_step_invalid") {
                s.inner.limiter.login_failed(&account);
            }
            ApiError(e).into_response()
        }
    }
}

async fn member_password_reset_inner(s: &PortalState, c: Caller, raw: String, org: String, member: String, b: TwoStepIn) -> MiniResult<Value> {
    let (user, org_key, member_id) = (c.user.clone(), org.clone(), member.clone());
    s.store.read(move |tx| orgs::check_member_password_reset(tx, &user, &org_key, &member_id).map(|_| ())).await?;
    let password = b.password.filter(|p| !p.is_empty())
        .ok_or_else(|| MiniError::invalid("Your password is required.").with_detail(json!({"code": "password_required", "field": "password"})))?;
    let code = b.code.filter(|c| c.len() <= 64);
    let (email, user_id) = (c.user.email.clone(), c.user.id.clone());
    let stored = s.store.read(move |tx| tx.user_by_email(&email)).await?;
    let Some((_, hash)) = stored.filter(|(u, _)| u.id == user_id) else {
        return Err(MiniError::new(ErrorCode::Unauthenticated, "Sign in to continue."));
    };
    if !hash.starts_with("$argon2") {
        return Err(MiniError::invalid("Your account signs in with an identity provider, so you cannot confirm with a password here. Ask the portal's operator to reset this person's password.")
            .with_detail(json!({"code": "no_local_password"})));
    }
    if !verify_password(password, hash.clone()).await? {
        return Err(MiniError::forbidden("The password is not right.").with_detail(json!({"code": "wrong_password", "field": "password"})));
    }
    s.store
        .write(move |tx| {
            let caller = caller_in_tx(tx, &raw, &c)?;
            // The password may have been changed while Argon2 was checking the old one.
            if !tx.user_by_email(&caller.user.email)?.is_some_and(|(u, h)| u.id == caller.user.id && h == hash) {
                return Err(MiniError::new(ErrorCode::Unauthenticated, "Sign in again: your password changed."));
            }
            // Judged before the code is used up, so a refusal does not spend the owner's code.
            orgs::check_member_password_reset(tx, &caller.user, &org, &member)?;
            crate::two_step::prove_again(tx, &caller.user.id, code.as_deref())?;
            orgs::issue_member_password_reset(tx, &caller.user, &org, &member)
        })
        .await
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

async fn get_invite_operation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, operation)): Path<(String, String)>,
) -> Response {
    let response = s.store.read(move |tx| orgs::get_invite_operation(tx, &c.user, &org, &operation))
        .await.map(Json).map_err(ApiError);
    let mut response = response.into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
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

async fn get_invite_replacement(
    State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>,
) -> Response {
    let result = s.store.read(move |tx| orgs::get_invite_replacement(tx, &c.user, &org, &id)).await;
    let mut response = result.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn replace_invite(
    State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>,
) -> ApiResult<Response> {
    let url = s.public_url.clone();
    let value = s.store.write(move |tx| orgs::replace_invite(tx, &c.user, &org, &id, url.as_deref())).await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(value)).into_response())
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

async fn portfolio_goal_options(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    Q(query): Q<service::portfolio::goal_change::OptionsQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::portfolio::goal_change::options(tx, &c.user, &id, query)).await)
}

async fn preview_portfolio_goal_change(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(body): JsonIn<service::portfolio::goal_change::Draft>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::portfolio::goal_change::preview(tx, &c.user, &id, body)).await)
}

async fn submit_portfolio_goal(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(body): JsonIn<service::portfolio::goal_change::Submit>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::portfolio::goal_change::submit(tx, &c.user, &id, body)).await)
}

async fn read_latest_portfolio_goal_proposal(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, ws)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::portfolio::goal_change::latest(tx, &c.user, &id, &ws)).await)
}

async fn portfolio_goal_review_status(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, ws, revision)): Path<(String, String, i64)>,
) -> Response {
    use service::portfolio::goal_change::team_review as review;
    private_json_response(s.store.read(move |tx| review::sender_status(tx, &c.user, &id, &ws, revision)).await)
}

async fn read_portfolio_goal_proposal(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, ws, revision)): Path<(String, String, i64)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::portfolio::goal_change::read(tx, &c.user, &id, &ws, revision)).await)
}

async fn read_portfolio_goal_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, ws, request)): Path<(String, String, String)>,
    Q(query): Q<service::portfolio::goal_change::ReceiptQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::portfolio::goal_change::receipt(tx, &c.user, &id, &ws, &request, query)).await)
}

async fn preview_portfolio_goal_review_share(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, ws, rev, recipient)): Path<(String, String, i64, String)>,
) -> Response {
    use service::portfolio::goal_change::team_review as review;
    private_json_response(s.store.read(move |tx| review::preview(tx, &c.user,
        review::Exact { portfolio: &id, requester: &ws, revision: rev, recipient: &recipient })).await)
}

async fn send_portfolio_goal_review_share(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, ws, rev, recipient)): Path<(String, String, i64, String)>,
    JsonIn(body): JsonIn<service::portfolio::goal_change::team_review::Confirm>,
) -> Response {
    use service::portfolio::goal_change::team_review as review;
    private_json_response(s.store.write(move |tx| review::send(tx, &c.user,
        review::Exact { portfolio: &id, requester: &ws, revision: rev, recipient: &recipient }, body)).await)
}

async fn list_received_goal_reviews(
    State(s): State<PortalState>, Auth(c): Auth, Path(recipient): Path<String>,
    Q(query): Q<service::portfolio::goal_change::team_review::DirectoryQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx|
        service::portfolio::goal_change::team_review::directory(tx, &c.user, &recipient, query)).await)
}

async fn read_received_goal_review(
    State(s): State<PortalState>, Auth(c): Auth, Path((recipient, id)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx|
        service::portfolio::goal_change::team_review::received(tx, &c.user, &recipient, &id)).await)
}

async fn preview_goal_acceptance_hold(
    State(s): State<PortalState>, Auth(c): Auth, Path((recipient, id, order)): Path<(String, String, String)>,
) -> Response {
    use service::portfolio::goal_change::team_review::holds;
    private_json_response(s.store.read(move |tx| holds::preview(tx, &c.user, &recipient, &id, &order)).await)
}

async fn place_goal_acceptance_hold(
    State(s): State<PortalState>, Auth(c): Auth, Path((recipient, id, order)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<service::portfolio::goal_change::team_review::holds::Confirm>,
) -> Response {
    use service::portfolio::goal_change::team_review::holds;
    private_json_response(s.store.write(move |tx| holds::place(tx, &c.user, &recipient, &id, &order, input)).await)
}

async fn read_placed_goal_hold(
    State(s): State<PortalState>, Auth(c): Auth, Path((recipient, id, order, binding)): Path<(String, String, String, String)>,
) -> Response {
    use service::portfolio::goal_change::team_review::holds;
    private_json_response(s.store.read(move |tx| holds::placed_receipt(tx, &c.user, &recipient, &id, &order, &binding)).await)
}

async fn read_goal_hold_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, id)): Path<(String, String)>,
) -> Response {
    use service::portfolio::goal_change::team_review::holds;
    private_json_response(s.store.read(move |tx| holds::read_receipt(tx, &c.user, &order, &id)).await)
}

async fn release_goal_acceptance_hold(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, id)): Path<(String, String)>,
) -> Response {
    use service::portfolio::goal_change::team_review::holds;
    private_json_response(s.store.write(move |tx| holds::release(tx, &c.user, &order, &id)).await)
}

async fn decide_received_goal_review(
    State(s): State<PortalState>, Auth(c): Auth, Path((recipient, id)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::portfolio::goal_change::team_review::Decide>,
) -> Response {
    private_json_response(s.store.write(move |tx|
        service::portfolio::goal_change::team_review::decide(tx, &c.user, &recipient, &id, input)).await)
}

async fn review_portfolio(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(input): JsonIn<service::portfolio::ReviewIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::portfolio::record_review(tx, u, &id, input))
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

async fn read_checkin_operation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((p, operation)): Path<(String, String)>,
) -> ApiResult {
    read!(s, c, |tx, u| {
        service::project_management::read_checkin_operation(tx, u, &p, &operation)
    })
}

async fn write_checkin_operation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((p, operation)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::project_management::CheckinOperationIn>,
) -> ApiResult {
    write!(s, c, |tx, u| {
        service::project_management::write_checkin_operation(tx, u, &p, &operation, input)
    })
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
    // Opened and measured before anything is sent, so a file that is not there is still the plain 500 it was. The
    // body is then read a chunk at a time: a download holds 64 KB, not the package (up to 50 MB each, all at once).
    let missing = |e: std::io::Error| MiniError::internal(format!("package file missing: {e}"));
    let file = tokio::fs::File::open(s.blobs.join(&row.blob_key)).await.map_err(missing)?;
    let meta = file.metadata().await.map_err(missing)?;
    if !meta.is_file() {
        return Err(MiniError::internal("package file missing: not a regular file").into());
    }
    let len = meta.len();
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
        // A streamed body has no length of its own; without this the response would turn into a chunked one.
        .header(header::CONTENT_LENGTH, len)
        .header(header::CONTENT_DISPOSITION, disposition)
        .header(header::ETAG, etag)
        .header(header::CACHE_CONTROL, "private, max-age=3600")
        .header("x-mini-sha256", row.sha256)
        .body(Body::from_stream(file_stream(file, len)))
        .map_err(|e| MiniError::internal(e.to_string()))?)
}

/// Bytes of a file held in memory at a time while it is sent to a client.
const DOWNLOAD_CHUNK_BYTES: usize = 64 * 1024;

/// Exactly the first `len` bytes of `file`, in chunks of at most [`DOWNLOAD_CHUNK_BYTES`]. The response says `len`
/// in its `Content-Length`, so a file that grew is cut there and one that ends early is an error (the connection
/// is dropped: the client sees a short download, never a complete-looking one).
fn file_stream(
    file: tokio::fs::File,
    len: u64,
) -> impl futures_util::Stream<Item = std::io::Result<axum::body::Bytes>> + Send + 'static {
    use tokio::io::AsyncReadExt;
    futures_util::stream::unfold((file, len), |(mut file, left)| async move {
        if left == 0 {
            return None;
        }
        let mut chunk = vec![0u8; left.min(DOWNLOAD_CHUNK_BYTES as u64) as usize];
        match file.read(&mut chunk).await {
            Ok(0) => {
                let early = std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "the package file ended early");
                Some((Err(early), (file, 0)))
            }
            Ok(n) => {
                chunk.truncate(n);
                Some((Ok(chunk.into()), (file, left - n as u64)))
            }
            Err(e) => Some((Err(e), (file, 0))),
        }
    })
}

#[cfg(test)]
#[test]
fn a_download_is_read_in_bounded_chunks_and_is_exactly_as_long_as_announced() {
    use futures_util::StreamExt;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("blob");
    let bytes: Vec<u8> = (0..DOWNLOAD_CHUNK_BYTES * 2 + 123).map(|i| (i % 251) as u8).collect();
    std::fs::write(&path, &bytes).unwrap();
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    rt.block_on(async {
        let read = |len: u64| {
            let path = path.clone();
            async move {
                let file = tokio::fs::File::open(&path).await.unwrap();
                file_stream(file, len).collect::<Vec<_>>().await
            }
        };
        // The whole file: every byte once, never more than a chunk at a time.
        let chunks = read(bytes.len() as u64).await;
        assert!(chunks.len() >= 3, "{} chunks", chunks.len());
        let mut got = Vec::new();
        for c in &chunks {
            let c = c.as_ref().unwrap();
            assert!(!c.is_empty() && c.len() <= DOWNLOAD_CHUNK_BYTES);
            got.extend_from_slice(c);
        }
        assert_eq!(got, bytes);
        // A file that grew after it was measured is cut at the announced length.
        let cut: usize = read(100).await.iter().map(|c| c.as_ref().unwrap().len()).sum();
        assert_eq!(cut, 100);
        // One that ends early is an error after its last byte, not a short body that looks whole.
        let short = read(bytes.len() as u64 + 1).await;
        let (last, sent) = short.split_last().unwrap();
        assert_eq!(last.as_ref().unwrap_err().kind(), std::io::ErrorKind::UnexpectedEof);
        assert_eq!(sent.iter().map(|c| c.as_ref().unwrap().len()).sum::<usize>(), bytes.len());
        assert!(read(0).await.is_empty());
    });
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

async fn read_rollout_promotion_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    Q(query): Q<rollouts::PromotionReceiptQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| rollouts::read_promotion_receipt(tx, &c.user, &id, query)).await)
}

async fn read_rollout_promotion_attempt(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    Q(query): Q<rollouts::PromotionAttemptReview>,
) -> Response {
    private_json_response(s.store.read(move |tx| rollouts::promotion_attempt_outcome(tx, &c.user, &id, query, false)).await)
}

async fn close_rollout_promotion_attempt(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(input): JsonIn<rollouts::PromotionAttemptReview>,
) -> Response {
    private_json_response(s.store.write(move |tx| rollouts::promotion_attempt_outcome(tx, &c.user, &id, input, true)).await)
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
    project: Option<String>,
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
        q.scope.as_deref(),
        q.project.as_deref()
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

async fn read_template_creation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, operation)): Path<(String, String)>,
) -> ApiResult {
    read!(s, c, |tx, u| admin::read_template_creation(tx, u, &org, &operation))
}

async fn write_template_creation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, operation)): Path<(String, String)>,
    JsonIn(input): JsonIn<admin::TemplateCreationIn>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::write_template_creation(tx, u, &org, &operation, input))
}

async fn close_template_creation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, operation)): Path<(String, String)>,
    JsonIn(input): JsonIn<admin::TemplateCreationCloseIn>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::close_template_creation(tx, u, &org, &operation, input))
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReviewedTemplatePatch {
    expected_updated_at: i64,
    #[serde(flatten)]
    patch: admin::TemplatePatch,
}

async fn update_reviewed_template(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<ReviewedTemplatePatch>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::update_template_at(tx, u, &id, b.patch, Some(b.expected_updated_at))
        .map(|t| json!({"template": t})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReviewedTemplateDelete {
    expected_updated_at: i64,
}

async fn delete_reviewed_template(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    Q(q): Q<ReviewedTemplateDelete>,
) -> ApiResult {
    write!(s, c, |tx, u| admin::delete_template_at(tx, u, &id, Some(q.expected_updated_at)))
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

async fn get_joint_run(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> Response {
    private_json_response(s.store.read(move |tx| service::joint_run::get(tx, &c.user, &org, &id)).await)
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
    write!(s, c, |tx, u| service::joint_run::reconcile(tx, u, &org, &id, None))
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct JointSettlementIn {
    review: String,
}

async fn reconcile_reviewed_joint_run(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<JointSettlementIn>) -> ApiResult {
    if b.review.len() != 64 || !b.review.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return Err(MiniError::invalid("Expected the reviewed settlement reference.").into());
    }
    write!(s, c, |tx, u| service::joint_run::reconcile(tx, u, &org, &id, Some(&b.review)))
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

async fn get_gateway(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> Response {
    private_json_response(s.store.read(move |tx| service::gateway::get(tx, &c.user, &org)).await)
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

async fn gateway_estimate_correction(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> Response {
    private_json_response(s.store.read(move |tx| service::gateway_log::estimate_correction_receipt(tx, &c.user, &org, &id)).await)
}

async fn gateway_correct_estimate(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::gateway_log::EstimateCorrectionIn>) -> Response {
    private_json_response(s.store.write(move |tx| service::gateway_log::correct_estimate(tx, &c.user, &org, &id, input)).await)
}

async fn gateway_estimate_review(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> Response {
    private_json_response(s.store.read(move |tx| service::gateway_log::estimate_review(tx, &c.user, &org, &id)).await)
}

async fn gateway_usage_hold_review(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> Response {
    private_json_response(s.store.read(move |tx| service::gateway_log::usage_hold_review(tx, &c.user, &org, &id)).await)
}

async fn gateway_usage_hold_release_receipt(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> Response {
    private_json_response(s.store.read(move |tx| service::gateway_log::usage_hold_release_receipt(tx, &c.user, &org, &id)).await)
}

async fn gateway_release_usage_hold(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::gateway_log::UsageHoldReleaseIn>) -> Response {
    private_json_response(s.store.write(move |tx| service::gateway_log::release_usage_hold(tx, &c.user, &org, &id, input)).await)
}

async fn gateway_usage_hold_charge_receipt(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> Response {
    private_json_response(s.store.read(move |tx| service::gateway_log::usage_hold_charge_receipt(tx, &c.user, &org, &id)).await)
}

async fn gateway_book_usage_hold(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::gateway_log::UsageHoldChargeIn>) -> Response {
    private_json_response(s.store.write(move |tx| service::gateway_log::book_usage_hold(tx, &c.user, &org, &id, input)).await)
}

async fn gateway_usage_review_closure(State(s): State<PortalState>, Auth(c): Auth, Path((org, id, revision)): Path<(String, String, i64)>) -> Response {
    private_json_response(s.store.read(move |tx| service::gateway_log::usage_review_closure_receipt(tx, &c.user, &org, &id, revision)).await)
}

async fn gateway_close_usage_review(State(s): State<PortalState>, Auth(c): Auth, Path((org, id, revision)): Path<(String, String, i64)>, JsonIn(input): JsonIn<service::gateway_log::UsageReviewClosureIn>) -> Response {
    private_json_response(s.store.write(move |tx| service::gateway_log::close_usage_review(tx, &c.user, &org, &id, revision, input)).await)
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

async fn decline_task_report(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<tasks::work::DeclineReportIn>) -> ApiResult {
    write!(s, c, |tx, u| tasks::work::decline_report(tx, u, &id, b))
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

async fn idp_apply_reviewed(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::idp::apply_reviewed(tx, u, &org, b))
}

async fn idp_prepare_reviewed(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::idp::prepare_reviewed(tx, u, &org, b))
}

async fn idp_prepared_status(State(s): State<PortalState>, Auth(c): Auth, Path((org, event)): Path<(String, String)>) -> ApiResult {
    read!(s, c, |tx, u| service::idp::prepared_status(tx, u, &org, &event))
}

async fn idp_close_prepared(State(s): State<PortalState>, Auth(c): Auth, Path((org, event)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::idp::close_prepared(tx, u, &org, &event, b))
}

async fn idp_commit_reviewed(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::idp::commit_reviewed(tx, u, &org, b))
}

async fn idp_reviewed_apply_receipt(State(s): State<PortalState>, Auth(c): Auth, Path((org, event)): Path<(String, String)>) -> ApiResult {
    read!(s, c, |tx, u| service::idp::reviewed_apply_receipt(tx, u, &org, &event))
}

async fn idp_reconcile_group(State(s): State<PortalState>, Auth(c): Auth, Path((org, group)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    write!(s, c, |tx, u| service::idp::reconcile_group(tx, u, &org, &group, b))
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

/// Report age remains compatible with timestamp-only backups. A restore match requires a full modern identity.
async fn read_backup_evidence(s: &PortalState) -> Option<service::restore_proof::BackupIdentity> {
    let path = s.blobs.parent()?.join("backup-report.json");
    let meta = tokio::fs::symlink_metadata(&path).await.ok()?;
    if !meta.is_file() || meta.len() > 1024 { return None; }
    let text = tokio::fs::read_to_string(&path).await.ok()?;
    if text.len() > 1024 { return None; }
    let taken = serde_json::from_str::<Value>(&text).ok()?.get("takenAt")?.as_i64().filter(|t| *t > 0)?;
    let seen = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(taken);
    s.health().record_backup(taken, seen);
    serde_json::from_str::<service::restore_proof::BackupIdentity>(&text).ok().filter(|identity| identity.valid())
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
    let backup = read_backup_evidence(&s).await;
    let board = s.health().clone();
    let closed = s.events().is_closed();
    let now = mini_contract::now_ms();
    read!(s, c, |tx, u| {
        let mut report = admin::health_export(tx, u, &board, closed, now)?;
        report["restoreProof"] = service::restore_proof::summary(tx, backup.as_ref(), now)?;
        Ok::<_, MiniError>(report)
    })
}

async fn admin_health(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    let backup = read_backup_evidence(&s).await;
    let board = s.health().clone();
    let closed = s.events().is_closed();
    let now = mini_contract::now_ms();
    read!(s, c, |tx, u| {
        let mut report = admin::health_report(tx, u, &board, closed, now)?;
        report["restoreProof"] = service::restore_proof::summary(tx, backup.as_ref(), now)?;
        report["restoreProof"]["currentBackupContentSha256"] =
            json!(backup.as_ref().map(service::restore_proof::BackupIdentity::content_sha256));
        Ok::<_, MiniError>(report)
    })
}

async fn admin_record_restore_proof(State(s): State<PortalState>, Auth(c): Auth,
    JsonIn(proof): JsonIn<service::restore_proof::Proof>) -> ApiResult {
    let backup = read_backup_evidence(&s).await;
    let now = mini_contract::now_ms();
    write!(s, c, |tx, u| service::restore_proof::record(tx, u, backup.as_ref(), proof, now))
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

async fn publish_ws_workshop(
    State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>, JsonIn(b): JsonIn<tasks::WorkshopPublicationIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::publish_workshop(tx, u, &ScopeRef::Workspace(ws), b))
}

async fn publish_project_workshop(
    State(s): State<PortalState>, Auth(c): Auth, Path(p): Path<String>, JsonIn(b): JsonIn<tasks::WorkshopPublicationIn>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::publish_workshop(tx, u, &ScopeRef::Project(p), b))
}

async fn read_ws_workshop_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, key)): Path<(String, String)>,
    Q(q): Q<tasks::WorkshopReceiptQuery>,
) -> Result<Response, ApiError> {
    let value = s.store.read(move |tx| tasks::workshop_receipt(tx, &c.user, &ScopeRef::Workspace(ws), &key, q)).await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(value)).into_response())
}

async fn read_project_workshop_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((project, key)): Path<(String, String)>,
    Q(q): Q<tasks::WorkshopReceiptQuery>,
) -> Result<Response, ApiError> {
    let value = s.store.read(move |tx| tasks::workshop_receipt(tx, &c.user, &ScopeRef::Project(project), &key, q)).await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(value)).into_response())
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

async fn assigned_agent_preflight(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(input): JsonIn<tasks::AssignedAgentPreflightIn>,
) -> ApiResult {
    read!(s, c, |tx, u| tasks::assigned_agent_preflight(tx, u, &id, &input))
}

async fn start_assigned_agent(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(input): JsonIn<tasks::AssignedAgentStartIn>,
) -> Response {
    let result = s.store.write(move |tx| tasks::start_assigned_agent(tx, &c.user, &id, input)).await;
    let mut response = result.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn read_assigned_agent_admission(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
) -> Response {
    let result = s.store.read(move |tx| tasks::read_assigned_agent_admission(tx, &c.user, &id, &operation)).await;
    let mut response = result.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn save_assigned_agent_result(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentResultIn>,
) -> Response {
    let result = s.store.write(move |tx| tasks::save_assigned_agent_result(tx, &c.user, &id, &operation, input)).await;
    let mut response = result.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn read_assigned_agent_result(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
) -> Response {
    let result = s.store.read(move |tx| tasks::read_assigned_agent_result(tx, &c.user, &id, &operation)).await;
    let mut response = result.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn read_assigned_revision_publication(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::read_assigned_revision_publication(tx, &c.user, &id, &operation)).await)
}

fn publish_assigned_plan_inbox_change(hub: &events::EventHub, (value, change): (Value, Option<tasks::AssignedPlanInboxChange>)) -> Value {
    if let Some(change) = change {
        hub.publish_assigned_plan_inbox_change(&change.org, &change.project, &change.author, &change.reviewer);
    }
    value
}

async fn publish_assigned_revision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentRevisionPublishIn>,
) -> Response {
    private_json_response(s.store.write_after_commit(move |tx| tasks::publish_assigned_revision(tx, &c.user, &id, &operation, input), publish_assigned_plan_inbox_change).await)
}

async fn read_assigned_revision_decision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, result, draft)): Path<(String, String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::read_assigned_revision_decision(tx, &c.user, &id, &result, &draft)).await)
}

async fn decide_assigned_revision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, result, draft)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentRevisionDecisionIn>,
) -> Response {
    private_json_response(s.store.write_after_commit(move |tx| tasks::decide_assigned_revision(tx, &c.user, &id, &result, &draft, input), publish_assigned_plan_inbox_change).await)
}

async fn read_published_assigned_revision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, result)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::read_published_assigned_revision(tx, &c.user, &id, &result)).await)
}

async fn read_assigned_plan_revision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::read_assigned_plan_revision(tx, &c.user, &id, &operation)).await)
}

async fn save_assigned_plan_revision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentRevisionSaveIn>,
) -> Response {
    private_json_response(s.store.write(move |tx| tasks::save_assigned_plan_revision(tx, &c.user, &id, &operation, input)).await)
}

async fn preview_assigned_plan_revision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentRevisionPreviewIn>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::preview_assigned_plan_revision(tx, &c.user, &id, &operation, &input)).await)
}

async fn preview_assigned_plan_successor(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedPlanSuccessorPreviewIn>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::preview_assigned_plan_successor(tx, &c.user, &id, &operation, &input)).await)
}

async fn read_assigned_plan_successor_draft(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation, parent)): Path<(String, String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::read_assigned_plan_successor_draft(tx, &c.user, &id, &operation, &parent)).await)
}

async fn save_assigned_plan_successor_draft(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation, parent)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedPlanSuccessorSaveIn>,
) -> Response {
    private_json_response(s.store.write(move |tx| tasks::save_assigned_plan_successor_draft(tx, &c.user, &id, &operation, &parent, input)).await)
}

async fn read_assigned_plan_successor_publication(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation, parent)): Path<(String, String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::read_assigned_plan_successor_publication(tx, &c.user, &id, &operation, &parent)).await)
}

async fn publish_assigned_plan_successor(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation, parent)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedPlanSuccessorPublishIn>,
) -> Response {
    private_json_response(s.store.write_after_commit(move |tx| tasks::publish_assigned_plan_successor(tx, &c.user, &id, &operation, &parent, input), publish_assigned_plan_inbox_change).await)
}

async fn read_published_assigned_successor(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, original, parent)): Path<(String, String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::read_published_assigned_successor(tx, &c.user, &id, &original, &parent)).await)
}

async fn read_assigned_plan_successor_decision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, original, parent, child)): Path<(String, String, String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::read_assigned_plan_successor_decision(tx, &c.user, &id, &original, &parent, &child)).await)
}

async fn decide_assigned_plan_successor(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, original, parent, child)): Path<(String, String, String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentRevisionDecisionIn>,
) -> Response {
    private_json_response(s.store.write_after_commit(move |tx| tasks::decide_assigned_plan_successor(tx, &c.user, &id, &original, &parent, &child, input), publish_assigned_plan_inbox_change).await)
}

async fn preview_assigned_agent_review(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentReviewPreviewIn>,
) -> Response {
    let result = s.store.read(move |tx| tasks::preview_assigned_agent_review(tx, &c.user, &id, &operation, &input)).await;
    let mut response = result.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn publish_assigned_agent_review(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentReviewIn>,
) -> Response {
    let result = s.store.write(move |tx| tasks::publish_assigned_agent_review(tx, &c.user, &id, &operation, input)).await;
    let mut response = result.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn read_assigned_agent_review_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation)): Path<(String, String)>,
) -> Response {
    let result = s.store.read(move |tx| tasks::read_assigned_agent_review_receipt(tx, &c.user, &id, &operation)).await;
    let mut response = result.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn read_assigned_agent_plan_for_review(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
) -> Response {
    let result = s.store.read(move |tx| tasks::read_assigned_agent_plan_for_review(tx, &c.user, &id)).await;
    let mut response = result.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn read_assigned_plan_signoff(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, result)): Path<(String, String)>,
) -> Response {
    let value = s.store.read(move |tx| tasks::read_assigned_plan_signoff(tx, &c.user, &id, &result)).await;
    let mut response = value.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn sign_off_assigned_plan(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, result)): Path<(String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentPlanSignoffIn>,
) -> Response {
    let value = s.store.write(move |tx| tasks::sign_off_assigned_plan(tx, &c.user, &id, &result, input)).await;
    let mut response = value.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn read_assigned_plan_changes(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, result)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::read_assigned_plan_changes(tx, &c.user, &id, &result)).await)
}

async fn request_assigned_plan_changes(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, result)): Path<(String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentPlanChangesIn>,
) -> Response {
    private_json_response(s.store.write_after_commit(move |tx| tasks::request_assigned_plan_changes(tx, &c.user, &id, &result, input), publish_assigned_plan_inbox_change).await)
}

async fn read_review_coverage(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult<Response> {
    let value = s.store.read(move |tx| service::review_coverage::read(tx, &c.user, &id)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(value)).into_response())
}

async fn offer_review_coverage(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(b): JsonIn<service::review_coverage::OfferIn>) -> ApiResult {
    write!(s, c, |tx, u| service::review_coverage::offer(tx, u, &id, b))
}

async fn read_exact_review_coverage(State(s): State<PortalState>, Auth(c): Auth,
    Path((id, offer)): Path<(String, String)>) -> ApiResult<Response> {
    let value = s.store.read(move |tx| service::review_coverage::read_exact(tx, &c.user, &id, &offer)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(value)).into_response())
}

async fn read_review_coverage_request(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, request)): Path<(String, String)>,
) -> ApiResult<Response> {
    let value = s.store.read(move |tx| service::review_coverage::read_request(tx, &c.user, &id, &request)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(value)).into_response())
}

async fn decide_review_coverage(State(s): State<PortalState>, Auth(c): Auth, Path((id, offer)): Path<(String, String)>,
    JsonIn(b): JsonIn<service::review_coverage::DispositionIn>) -> ApiResult {
    write!(s, c, |tx, u| service::review_coverage::disposition(tx, u, &id, &offer, b))
}

async fn accept_review_coverage(State(s): State<PortalState>, Auth(c): Auth, Path((id, offer)): Path<(String, String)>,
    JsonIn(b): JsonIn<service::review_coverage::AcceptIn>) -> ApiResult {
    write!(s, c, |tx, u| service::review_coverage::accept(tx, u, &id, &offer, b))
}

async fn task_completion_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, Q(q): Q<tasks::CompletionReceiptQuery>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| tasks::completion_receipt(tx, &c.user, &id, &q)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

async fn patch_task(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<tasks::TaskPatch>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::update_task(tx, u, &id, b))
}

async fn list_task_text_proposals(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| tasks::list_task_text_proposals(tx, &c.user, &id)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

async fn propose_task_text(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<tasks::ProposeTaskText>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::propose_task_text(tx, u, &id, b))
}

async fn preview_task_text(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<tasks::PreviewTaskText>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| tasks::preview_task_text(tx, &c.user, &id, b)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

async fn get_task_merge_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, request)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::task_merge_receipt(tx, &c.user, &id, &request)).await)
}

async fn apply_task_text(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<tasks::ApplyTaskText>,
) -> ApiResult {
    write!(s, c, |tx, u| tasks::apply_task_text(tx, u, &id, b))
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

async fn preview_task_delete(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> Response {
    private_json_response(s.store.read(move |tx| tasks::preview_task_delete(tx, &c.user, &id)).await)
}

async fn delete_reviewed_task(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<tasks::ReviewedTaskDelete>,
) -> Response {
    private_json_response(s.store.write(move |tx| tasks::delete_reviewed_task(tx, &c.user, &id, b)).await)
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
async fn open_assigned_plan_change(
    State(s): State<PortalState>, Auth(c): Auth, Path((org,id)): Path<(String,String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::discussion::open_assigned_plan_change(tx, &c.user, &org, &id)).await)
}

async fn open_assigned_plan_revision(
    State(s): State<PortalState>, Auth(c): Auth, Path((org,id)): Path<(String,String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::discussion::open_assigned_plan_revision(tx, &c.user, &org, &id)).await)
}

async fn open_assigned_plan_outcome(
    State(s): State<PortalState>, Auth(c): Auth, Path((org,id)): Path<(String,String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| tasks::discussion::open_assigned_plan_outcome(tx, &c.user, &org, &id)).await)
}

async fn open_assigned_plan_successor(State(s): State<PortalState>, Auth(c): Auth, Path((org,id)): Path<(String,String)>) -> Response {
    private_json_response(s.store.read(move |tx| tasks::discussion::open_assigned_plan_successor(tx,&c.user,&org,&id,false)).await)
}

async fn open_assigned_plan_successor_outcome(State(s): State<PortalState>, Auth(c): Auth, Path((org,id)): Path<(String,String)>) -> Response {
    private_json_response(s.store.read(move |tx| tasks::discussion::open_assigned_plan_successor(tx,&c.user,&org,&id,true)).await)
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
    let epoch = s.events().epoch();
    read!(s, c, |tx, u| {
        let mut answer = collab::load(tx, u, &p, q.since)?;
        if collab::is_browser_walkthrough(&p) && answer.get("entries").is_some() {
            answer["walkthroughEpoch"] = json!(epoch);
            answer["walkthroughShare"] = json!(true);
            answer["walkthroughRemoveGuest"] = json!(true);
            answer["walkthroughInviteGuest"] = json!(true);
            answer["walkthroughPresence"] = json!(true);
        }
        if collab::is_workshop_room(&p) && answer.get("entries").is_some() {
            answer["canvasWorkshopCloseEpoch"] = json!(epoch);
        }
        Ok(answer)
    })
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

async fn collab_notes_brief_initialize(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<collab::NotesBriefInitializeIn>,
) -> ApiResult {
    let answer = s.store.write_after_commit(
        move |tx| collab::initialize_notes_brief(tx, &c.user, &p, b),
        |hub, (answer, event)| {
            if let Some(event) = event { hub.publish_collab_ops(event); }
            answer
        },
    ).await?;
    Ok(Json(answer))
}

async fn collab_workshop_close(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<collab::WorkshopCloseIn>,
) -> ApiResult {
    let epoch = s.events().epoch();
    let answer = s.store.write_after_commit(
        move |tx| collab::close_workshop(tx, &c.user, &p, b, epoch),
        |hub, (answer, event)| {
            if let Some(event) = event { hub.publish_collab_ops(event); }
            answer
        },
    ).await?;
    Ok(Json(answer))
}

#[derive(Deserialize)]
struct WorkshopReceiptPath {
    org: String,
    scope_kind: String,
    scope_id: String,
    app_id: String,
    room: String,
    workshop: String,
}

async fn collab_workshop_ballot_receipt(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<WorkshopReceiptPath>,
    Query(q): Query<collab::WorkshopBallotQuery>,
) -> Response {
    let room = collab::RoomPath { org: p.org, scope_kind: p.scope_kind, scope_id: p.scope_id, app_id: p.app_id, room: p.room };
    private_json_response(s.store.read(move |tx|
        collab::workshop_ballot_receipt(tx, &c.user, &room, &p.workshop, q)).await)
}

async fn collab_walkthrough_end(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<collab::WalkthroughEndIn>,
) -> ApiResult {
    let user = c.user;
    let epoch = s.events().epoch();
    let answer = s.store.write_after_commit(
        move |tx| collab::end_walkthrough(tx, &user, &p, b, epoch),
        |hub, (answer, event)| {
            if let Some(event) = event {
                hub.publish_collab_ops(event);
            }
            answer
        },
    ).await?;
    Ok(Json(answer))
}

async fn collab_walkthrough_share(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<collab::WalkthroughShareIn>,
) -> ApiResult {
    let user = c.user;
    let epoch = s.events().epoch();
    let answer = s.store.write_after_commit(
        move |tx| collab::share_walkthrough(tx, &user, &p, b, epoch),
        |hub, (answer, event)| {
            if let Some(event) = event {
                hub.publish_collab_ops(event);
            }
            answer
        },
    ).await?;
    Ok(Json(answer))
}

async fn collab_walkthrough_share_receipt(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    Query(q): Query<collab::WalkthroughShareReceiptQuery>,
) -> Response {
    let epoch = s.events().epoch();
    private_json_response(s.store.read(move |tx|
        collab::read_walkthrough_share_receipt(tx, &c.user, &p, q, epoch)).await)
}

async fn collab_walkthrough_remove_guest(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<collab::WalkthroughRemoveGuestIn>,
) -> ApiResult {
    let user = c.user;
    let epoch = s.events().epoch();
    let answer = s.store.write_after_commit(
        move |tx| collab::remove_walkthrough_guest(tx, &user, &p, b, epoch),
        |hub, (answer, event)| {
            if let Some(event) = event {
                hub.publish_collab_ops(event);
            }
            answer
        },
    ).await?;
    Ok(Json(answer))
}

async fn collab_walkthrough_invite_candidates(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<collab::WalkthroughInviteCandidatesIn>,
) -> ApiResult {
    let epoch = s.events().epoch();
    read!(s, c, |tx, u| collab::walkthrough_invite_candidates(tx, u, &p, b, epoch))
}

async fn collab_walkthrough_invite(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<collab::WalkthroughInviteIn>,
) -> ApiResult {
    let user = c.user;
    let epoch = s.events().epoch();
    let answer = s.store.write_after_commit(
        move |tx| collab::invite_walkthrough_guest(tx, &user, &p, b, epoch),
        |hub, (answer, event)| {
            if let Some(event) = event {
                hub.publish_collab_ops(event);
            }
            answer
        },
    ).await?;
    Ok(Json(answer))
}

async fn collab_walkthrough_presence(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<collab::WalkthroughPresenceIn>,
) -> ApiResult {
    let user = c.user;
    let epoch = s.events().epoch();
    // No room records are written. Serialize validation and emission with End and other walked room changes.
    s.store.write_after_commit(
        move |tx| collab::walkthrough_presence(tx, &user, &p, b, epoch),
        |hub, event| hub.publish_collab_presence(event),
    ).await?;
    Ok(Json(json!({"ok": true})))
}

async fn collab_presence(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    JsonIn(b): JsonIn<Value>,
) -> ApiResult {
    let event = collab::presence_fast(&s.store, &c.user, &p, b).await?;
    s.events().publish_collab_presence(event);
    Ok(Json(json!({"ok": true})))
}

async fn collab_delete(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
) -> ApiResult {
    let user = c.user;
    let answer = s.store.write_after_commit(
        move |tx| collab::delete(tx, &user, &p),
        |hub, (answer, event)| {
            if let Some(event) = event { hub.publish_collab_ops(event); }
            answer
        },
    ).await?;
    Ok(Json(answer))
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

async fn conversation_message_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((org, id, client_id)): Path<(String, String, String)>,
) -> Response {
    let result = s.store.read(move |tx| messages::read_send_receipt(tx, &c.user, &org, &id, &client_id)).await;
    let mut response = result.map(Json).map_err(ApiError).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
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

async fn list_playbook_publications(
    State(s): State<PortalState>, Auth(c): Auth, Path(pid): Path<String>, Q(query): Q<service::playbooks::PlaybookListQuery>,
) -> ApiResult {
    read!(s, c, |tx, u| service::playbooks::list_project(tx, u, &pid, &query))
}

async fn list_my_retired_playbooks(
    State(s): State<PortalState>, Auth(c): Auth, Path(pid): Path<String>, Q(query): Q<service::playbooks::PlaybookListQuery>,
) -> ApiResult<Response> {
    let page = s.store.read(move |tx| service::playbooks::list_retired_by_me(tx, &c.user, &pid, &query)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(page)).into_response())
}

async fn list_playbook_shared_actions(
    State(s): State<PortalState>, Auth(c): Auth, Path(pid): Path<String>,
    Q(query): Q<service::shared_action_fixture::DirectoryQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::playbooks::shared_action_options(tx, &c.user, &pid, query)).await)
}

async fn preview_playbook_shared_action(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, owner, revision)): Path<(String, String, i64)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::playbooks::shared_action_preview(tx, &c.user, &pid, &owner, revision)).await)
}

async fn publish_playbook_revision(State(s): State<PortalState>, Auth(c): Auth, Path(pid): Path<String>,
    JsonIn(b): JsonIn<service::playbooks::Publication>) -> ApiResult {
    write!(s, c, |tx, u| service::playbooks::publish(tx, u, &pid, b))
}

async fn get_playbook_revision(State(s): State<PortalState>, Auth(c): Auth,
    Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::playbooks::read_revision(tx, &c.user, &pid, &publisher, &id, revision)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

async fn preview_playbook_fixture(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>,
    JsonIn(input): JsonIn<service::playbooks::fixture_rehearsal::Plan>,
) -> Response {
    use service::playbooks::fixture_rehearsal as fixture;
    private_json_response(s.store.read(move |tx| fixture::preview(tx, &c.user,
        fixture::ExactPlaybook { project: &pid, publisher: &publisher, id: &id, revision }, input)).await)
}

async fn run_playbook_fixture(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>,
    JsonIn(input): JsonIn<service::playbooks::fixture_rehearsal::Confirm>,
) -> Response {
    use service::playbooks::fixture_rehearsal as fixture;
    private_json_response(s.store.write(move |tx| fixture::run(tx, &c.user,
        fixture::ExactPlaybook { project: &pid, publisher: &publisher, id: &id, revision }, input)).await)
}

async fn read_playbook_fixture_receipt(
    State(s): State<PortalState>, Auth(c): Auth,
    Path((pid, publisher, id, revision, request)): Path<(String, String, String, i64, String)>,
    Q(query): Q<service::playbooks::fixture_rehearsal::ReceiptQuery>,
) -> Response {
    use service::playbooks::fixture_rehearsal as fixture;
    private_json_response(s.store.read(move |tx| fixture::receipt(tx, &c.user,
        fixture::ExactPlaybook { project: &pid, publisher: &publisher, id: &id, revision }, &request, query)).await)
}

async fn retire_playbook_revision(State(s): State<PortalState>, Auth(c): Auth,
    Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>) -> ApiResult {
    write!(s, c, |tx, u| service::playbooks::retire(tx, u, &pid, &publisher, &id, revision, None))
}

async fn retire_playbook_with_successor(State(s): State<PortalState>, Auth(c): Auth,
    Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>,
    JsonIn(b): JsonIn<service::playbooks::ReviewedSuccessor>) -> ApiResult {
    write!(s, c, |tx, u| service::playbooks::retire(tx, u, &pid, &publisher, &id, revision, Some(b)))
}

async fn preview_playbook_successor(State(s): State<PortalState>, Auth(c): Auth,
    Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>,
    JsonIn(b): JsonIn<service::playbooks::ReviewedSuccessor>) -> ApiResult {
    read!(s, c, |tx, u| service::playbooks::preview_successor(tx, u, &pid, &publisher, &id, revision, b))
}

async fn withdraw_playbook_successor(State(s): State<PortalState>, Auth(c): Auth,
    Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>,
    JsonIn(b): JsonIn<service::playbooks::ReviewedSuccessor>) -> ApiResult {
    write!(s, c, |tx, u| service::playbooks::withdraw_successor(tx, u, &pid, &publisher, &id, revision, b))
}

// ---------------------------------------------------------------- shared snapshots

fn agent_progress_routes() -> Router<PortalState> {
    let routes = Router::new();
    #[cfg(feature = "agent-progress-checkpoints")]
    let routes = routes
        .route("/projects/{pid}/agent-progress", post(share_agent_progress).layer(DefaultBodyLimit::max(1024)))
        .route("/projects/{pid}/agent-progress/{id}", get(read_agent_progress))
        .route("/projects/{pid}/agent-progress/{id}/revoke", get(read_agent_progress_revocation).post(revoke_agent_progress))
        .route("/projects/{pid}/agent-progress/requests/{key}", get(agent_progress_receipt))
        .route("/projects/{pid}/agent-progress/requests/{key}/terminal", get(agent_progress_terminal_receipt))
        .route_layer(middleware::from_fn(require_agent_progress_transport));
    routes
}

/// The generic Host proxy and app capability do not forward this header. Reserve a versioned
/// transport for these experimental routes; the marker is not authentication or user consent.
#[cfg(feature = "agent-progress-checkpoints")]
async fn require_agent_progress_transport(request: Request, next: Next) -> Response {
    let mut version = request.headers().get_all("x-mini-agent-progress-version").iter();
    if version.next().is_some_and(|v| v.as_bytes() == b"1") && version.next().is_none() {
        next.run(request).await
    } else {
        private_json_response(Err(MiniError::not_found("Progress checkpoint not found.")))
    }
}

#[cfg(feature = "agent-progress-checkpoints")]
async fn share_agent_progress(
    State(s): State<PortalState>, Auth(c): Auth, Path(pid): Path<String>,
    JsonIn(input): JsonIn<service::agent_progress::ShareIn>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::agent_progress::share(tx, &c.user, &pid, input)).await)
}

#[cfg(feature = "agent-progress-checkpoints")]
async fn read_agent_progress(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, id)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_progress::read(tx, &c.user, &pid, &id)).await)
}

#[cfg(feature = "agent-progress-checkpoints")]
async fn agent_progress_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, key)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_progress::receipt(tx, &c.user, &pid, &key)).await)
}

#[cfg(feature = "agent-progress-checkpoints")]
async fn agent_progress_terminal_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, key)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_progress::terminal_receipt(tx, &c.user, &pid, &key)).await)
}

#[cfg(feature = "agent-progress-checkpoints")]
async fn read_agent_progress_revocation(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, id)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_progress::revocation(tx, &c.user, &pid, &id)).await)
}

#[cfg(feature = "agent-progress-checkpoints")]
async fn revoke_agent_progress(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, id)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::agent_progress::revoke(tx, &c.user, &pid, &id)).await)
}

async fn create_packet_correction(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::research_packets::corrections::CreateIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::research_packets::corrections::create(tx, u, &pid, &packet, input))
}

async fn list_packet_corrections(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet)): Path<(String, String)>,
    Q(query): Q<service::research_packets::corrections::ListQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::research_packets::corrections::list(tx, &c.user, &pid, &packet, query)).await)
}

async fn read_packet_correction_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, request)): Path<(String, String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::research_packets::corrections::receipt(tx, &c.user, &pid, &packet, &request)).await)
}

async fn read_packet_correction_response(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, id)): Path<(String, String, String)>,
    Q(query): Q<service::research_packets::corrections::ListQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::research_packets::corrections::response(tx, &c.user, &pid, &packet, &id, query)).await)
}

async fn respond_to_packet_correction(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, id)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<service::research_packets::corrections::RespondIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::research_packets::corrections::respond(tx, u, &pid, &packet, &id, input))
}

async fn read_packet_correction_follow_up(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, id)): Path<(String, String, String)>,
    Q(query): Q<service::research_packets::corrections::ListQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::research_packets::corrections::follow_up(tx, &c.user, &pid, &packet, &id, query)).await)
}

async fn record_packet_correction_follow_up(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, id)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<service::research_packets::corrections::FollowUpIn>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::research_packets::corrections::record_follow_up(tx, &c.user, &pid, &packet, &id, input)).await)
}

async fn read_packet_correction_follow_up_attempt(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, id, attempt)): Path<(String, String, String, String)>,
    Q(query): Q<service::research_packets::corrections::FollowUpIn>,
) -> Response {
    private_json_response(s.store.read(move |tx|
        service::research_packets::corrections::follow_up_attempt(tx, &c.user, &service::research_packets::corrections::FollowUpAttemptRef { project: &pid, packet: &packet, id: &id, attempt: &attempt }, query, false)).await)
}

async fn close_packet_correction_follow_up_attempt(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, id, attempt)): Path<(String, String, String, String)>,
    JsonIn(input): JsonIn<service::research_packets::corrections::FollowUpIn>,
) -> Response {
    private_json_response(s.store.write(move |tx|
        service::research_packets::corrections::follow_up_attempt(tx, &c.user, &service::research_packets::corrections::FollowUpAttemptRef { project: &pid, packet: &packet, id: &id, attempt: &attempt }, input, true)).await)
}

async fn reserve_research_packet(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::research_packets::PrepareIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::research_packets::reserve(tx, u, &pid, &packet, input))
}

async fn read_packet_preparation(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, key)): Path<(String, String, String)>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::research_packets::read_preparation(tx, &c.user, &pid, &packet, &key)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

async fn publish_research_packet(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::research_packets::PublishIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::research_packets::publish(tx, u, &pid, &packet, input))
}

async fn research_packet_history(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet)): Path<(String, String)>,
    Q(query): Q<service::research_packets::HistoryQuery>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::research_packets::history(tx, &c.user, &pid, &packet, query)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

async fn close_research_packet_submission(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, submission)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<service::research_packets::ReserveIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::research_packets::close(tx, u, &pid, &packet, &submission, input))
}

async fn research_packet_submission(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, submission)): Path<(String, String, String)>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::research_packets::lookup_submission(tx, &c.user, &pid, &packet, &submission)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

async fn snapshot_storage(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::snapshots::storage_usage(tx, u, &org))
}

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

async fn share_answer(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((project, attempt)): Path<(String, String)>,
    JsonIn(answer): JsonIn<service::snapshots::AnswerShareIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::snapshots::share_answer(tx, u, &project, &attempt, answer))
}

async fn read_answer_share(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((project, attempt)): Path<(String, String)>,
) -> ApiResult {
    read!(s, c, |tx, u| service::snapshots::read_answer_share(tx, u, &project, &attempt))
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

async fn list_shared_action_fixtures(
    State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>,
    Q(query): Q<service::shared_action_fixture::DirectoryQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::shared_action_fixture::directory(tx, &c.user, &ws, query)).await)
}

async fn manage_shared_action_fixtures(
    State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::shared_action_fixture::management(tx, &c.user, &ws)).await)
}

async fn publish_shared_action_fixture(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, revision)): Path<(String, i64)>,
    JsonIn(body): JsonIn<service::shared_action_fixture::Publish>,
) -> ApiResult {
    write!(s, c, |tx, u| service::shared_action_fixture::publish(tx, u, &ws, revision, body))
}

async fn retire_shared_action_fixture(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, revision)): Path<(String, i64)>,
) -> ApiResult {
    write!(s, c, |tx, u| service::shared_action_fixture::retire(tx, u, &ws, revision))
}

async fn preview_shared_action_fixture(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, owner, revision)): Path<(String, String, i64)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::shared_action_fixture::preview(tx, &c.user, &ws, &owner, revision)).await)
}

async fn list_agent_services(
    State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::agent_services::list(tx, &c.user, &ws)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

async fn publish_agent_service(
    State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>, JsonIn(body): JsonIn<service::agent_services::ServiceSpec>,
) -> ApiResult {
    write!(s, c, |tx, u| service::agent_services::publish(tx, u, &ws, body))
}

async fn revise_agent_service(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id)): Path<(String, String)>, JsonIn(body): JsonIn<service::agent_services::Revise>,
) -> ApiResult {
    write!(s, c, |tx, u| service::agent_services::revise(tx, u, &ws, &id, body))
}

async fn retire_agent_service(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id)): Path<(String, String)>, JsonIn(body): JsonIn<service::agent_services::Retire>,
) -> ApiResult {
    write!(s, c, |tx, u| service::agent_services::retire(tx, u, &ws, &id, body))
}

async fn read_service_transfer(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id)): Path<(String, String)>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::agent_services::stewardship::read(tx, &c.user, &ws, &id)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

async fn read_service_transfer_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, offer)): Path<(String, String, String)>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::agent_services::stewardship::receipt(tx, &c.user, &ws, &id, &offer)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

async fn offer_service_transfer(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id)): Path<(String, String)>,
    JsonIn(body): JsonIn<service::agent_services::stewardship::Offer>,
) -> ApiResult {
    write!(s, c, |tx, u| service::agent_services::stewardship::offer(tx, u, &ws, &id, body))
}

async fn settle_service_transfer(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, offer, action)): Path<(String, String, String, String)>,
) -> ApiResult {
    write!(s, c, |tx, u| service::agent_services::stewardship::settle(tx, u, &ws, &id, &offer, &action))
}

async fn open_agent_service(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, revision)): Path<(String, String, i64)>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::agent_services::open(tx, &c.user, &ws, &id, revision)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

async fn service_rehearsal_reviewers(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, revision)): Path<(String, String, i64)>,
    Q(query): Q<service::agent_services::rehearsals::ReviewerQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_services::rehearsals::reviewers(tx, &c.user, &ws, &id, revision, query)).await)
}

async fn preview_service_rehearsal(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, revision)): Path<(String, String, i64)>,
    JsonIn(body): JsonIn<service::agent_services::rehearsals::PreviewIn>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::agent_services::rehearsals::preview(tx, &c.user, &ws, &id, revision, body)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

async fn publish_service_rehearsal(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, revision)): Path<(String, String, i64)>,
    JsonIn(body): JsonIn<service::agent_services::rehearsals::PublishIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::agent_services::rehearsals::publish(tx, u, &ws, &id, revision, body))
}

fn private_json_response(result: Result<Value, MiniError>) -> Response {
    let mut response = match result { Ok(data) => Json(data).into_response(), Err(err) => ApiError(err).into_response() };
    response.headers_mut().insert(axum::http::header::CACHE_CONTROL, axum::http::HeaderValue::from_static("no-store"));
    response
}

async fn service_rehearsal_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, request)): Path<(String, String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_services::rehearsals::receipt(tx, &c.user, &ws, &id, &request)).await)
}

async fn read_service_rehearsal(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_services::rehearsals::read(tx, &c.user, &id)).await)
}

async fn service_rehearsal_pilot_readiness(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_services::rehearsals::pilot_readiness(tx, &c.user, &id)).await)
}

async fn service_rehearsal_pilot_plan_preview(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_services::rehearsals::pilot_plan_preview(tx, &c.user, &id)).await)
}

async fn read_service_pilot_plan(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_services::rehearsals::pilot_review::read(tx, &c.user, &id)).await)
}

async fn share_service_pilot_plan(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(body): JsonIn<service::agent_services::rehearsals::pilot_review::ShareIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::agent_services::rehearsals::pilot_review::share(tx, u, &id, body))
}

async fn decide_service_pilot_plan(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(body): JsonIn<service::agent_services::rehearsals::pilot_review::DecideIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::agent_services::rehearsals::pilot_review::decide(tx, u, &id, body))
}

async fn list_service_rehearsals(
    State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>,
    Q(query): Q<service::agent_services::rehearsals::ListQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::agent_services::rehearsals::list(tx, &c.user, &ws, query)).await)
}

async fn decide_service_rehearsal(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(body): JsonIn<service::agent_services::rehearsals::DecisionIn>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::agent_services::rehearsals::decide(tx, &c.user, &id, body)).await)
}

async fn request_agent_service(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, revision)): Path<(String, String, i64)>,
    JsonIn(body): JsonIn<service::agent_services::ServiceRequest>,
) -> ApiResult {
    write!(s, c, |tx, u| service::agent_services::request(tx, u, &ws, &id, revision, body))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AgentReceiptQuery { key: String }

async fn agent_service_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, revision)): Path<(String, String, i64)>,
    Q(q): Q<AgentReceiptQuery>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::agent_services::receipt(tx, &c.user, &ws, &id, revision, &q.key)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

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

async fn work_order_fixture_pool_choices(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::choices(tx, &c.user, &order)).await)
}

async fn preview_work_order_fixture_dispatch(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
    JsonIn(input): JsonIn<service::p107_fixture_dispatch::Draft>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::preview(tx, &c.user, &order, input)).await)
}

async fn confirm_work_order_fixture_dispatch(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
    JsonIn(input): JsonIn<service::p107_fixture_dispatch::Confirm>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::p107_fixture_dispatch::confirm(tx, &c.user, &order, input, mini_contract::now_ms())).await)
}

async fn work_order_fixture_dispatch_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, request)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::receipt(tx, &c.user, &order, &request)).await)
}

async fn preview_work_order_fixture_control(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, action)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::preview_control(tx, &c.user, &order, &action)).await)
}

async fn confirm_work_order_fixture_control(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, action)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::p107_fixture_dispatch::ConfirmControl>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::p107_fixture_dispatch::confirm_control(tx, &c.user, &order, &action, input, mini_contract::now_ms())).await)
}

async fn work_order_fixture_control_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, request)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::control_receipt(tx, &c.user, &order, &request)).await)
}

async fn preview_work_order_fixture_renewal(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::preview_renewal(tx, &c.user, &order)).await)
}

async fn work_order_fixture_replacement_goal_choice(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::replacement_goal_choice(tx, &c.user, &order)).await)
}

async fn preview_work_order_fixture_replacement_goal(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
    JsonIn(input): JsonIn<service::p107_fixture_dispatch::ReplacementGoalPreview>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::preview_replacement_goal(tx, &c.user, &order, input)).await)
}

async fn confirm_work_order_fixture_replacement_goal(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
    JsonIn(input): JsonIn<service::p107_fixture_dispatch::ConfirmReplacementGoal>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::p107_fixture_dispatch::confirm_replacement_goal(tx, &c.user, &order, input, mini_contract::now_ms())).await)
}

async fn confirm_work_order_fixture_renewal(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
    JsonIn(input): JsonIn<service::p107_fixture_dispatch::ConfirmControl>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::p107_fixture_dispatch::confirm_renewal(tx, &c.user, &order, input, mini_contract::now_ms())).await)
}

async fn work_order_fixture_renewal_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, request)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::renewal_receipt(tx, &c.user, &order, &request)).await)
}

async fn read_work_order_fixture_result(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::result::shared(tx, &c.user, &order)).await)
}

async fn preview_work_order_fixture_result(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::result::preview(tx, &c.user, &order)).await)
}

async fn publish_work_order_fixture_result(
    State(s): State<PortalState>, Auth(c): Auth, Path(order): Path<String>,
    JsonIn(input): JsonIn<service::p107_fixture_dispatch::ConfirmControl>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::p107_fixture_dispatch::result::publish(tx, &c.user, &order, input, mini_contract::now_ms())).await)
}

async fn work_order_fixture_result_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, request)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::p107_fixture_dispatch::result::receipt(tx, &c.user, &order, &request)).await)
}

async fn get_work_order_timeline(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::work_orders::timeline::get(tx, &c.user, &id)).await)
}

async fn work_order_assignment_nominees(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    Q(query): Q<service::work_orders::AssignmentNomineesQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::work_orders::assignment_nominees(tx, &c.user, &id, query)).await)
}

async fn work_order_assignment_preflight(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    Q(query): Q<service::work_orders::AssignmentPreflightQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::work_orders::assignment_preflight(tx, &c.user, &id, query)).await)
}

async fn confirm_work_order_assignment_offer(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(input): JsonIn<service::work_orders::assignment::Confirm>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::work_orders::assignment::confirm(tx, &c.user, &id, input)).await)
}

async fn read_work_order_assignment_offer(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, offer)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::work_orders::assignment::read(tx, &c.user, &order, &offer)).await)
}

async fn accept_work_order_assignment_offer(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, offer)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::work_orders::assignment::Accept>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::work_orders::assignment::accept(tx, &c.user, &order, &offer, input)).await)
}

async fn dismiss_work_order_assignment_offer(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, offer)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::work_orders::assignment::Dismiss>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::work_orders::assignment::dismiss(tx, &c.user, &order, &offer, input)).await)
}

async fn read_work_order_assignment_offer_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((order, request)): Path<(String, String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::work_orders::assignment::receipt(tx, &c.user, &order, &request)).await)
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

async fn evidence_grant_lifecycle(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::evidence_grant::lifecycle(tx, &c.user, &id)).await)
}

async fn list_evidence_grants(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::evidence_grant::list(tx, &c.user, &id)).await)
}

async fn preview_evidence_grant(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::evidence_grant::GrantIn>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::evidence_grant::preview(tx, &c.user, &id, b)).await)
}

async fn create_evidence_grant(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::evidence_grant::GrantIn>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::evidence_grant::create(tx, &c.user, &id, b)).await)
}

async fn get_evidence_grant(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::evidence_grant::get(tx, &c.user, &id)).await)
}

async fn read_evidence_grant(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::evidence_grant::ReadIn>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::evidence_grant::read(tx, &c.user, &id, b)).await)
}

async fn revoke_evidence_grant(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(b): JsonIn<service::evidence_grant::RevokeIn>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::evidence_grant::revoke(tx, &c.user, &id, b)).await)
}

// ------------------------------------------------------------------- deliverables (contract, delivery, acceptance)

async fn compare_recommendations(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    Q(input): Q<service::deliverable::ComparisonIn>,
) -> ApiResult {
    read!(s, c, |tx, u| service::deliverable::compare(tx, u, &id, input))
}

async fn check_recommendation_evidence(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, Q(input): Q<service::deliverable::ComparisonIn>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::deliverable::comparison_evidence(tx, &c.user, &id, input)).await)
}

async fn preview_recommendation_summary(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, Q(input): Q<service::deliverable::ComparisonIn>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::deliverable::comparison_summary_preview(tx, &c.user, &id, input)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

async fn publish_recommendation_summary(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(input): JsonIn<service::deliverable::PublishProviderSummaryIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::deliverable::publish_provider_summary(tx, u, &id, input))
}

async fn read_recommendation_summary(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, Q(input): Q<service::deliverable::ProviderSummaryQuery>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::deliverable::published_provider_summary(tx, &c.user, &id, input)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

async fn decide_recommendations(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(id): Path<String>,
    JsonIn(input): JsonIn<service::deliverable::ComparisonDecisionIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::deliverable::decide_comparison(tx, u, &id, input))
}

async fn list_verification_checkpoints(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> ApiResult {
    read!(s, c, |tx, u| service::deliverable::verification_checkpoints(tx, u, &id))
}

async fn read_verification_proposal_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, request)): Path<(String, String)>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::deliverable::verification_proposal_receipt(tx, &c.user, &id, &request)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

async fn read_verification_checkpoint(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, checkpoint)): Path<(String, String)>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::deliverable::verification_checkpoint(tx, &c.user, &id, &checkpoint)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

async fn propose_verification_checkpoint(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(b): JsonIn<service::deliverable::VerificationProposalIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::deliverable::propose_verification(tx, u, &id, b))
}

async fn approve_verification_checkpoint(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, checkpoint)): Path<(String, String)>,
    JsonIn(b): JsonIn<service::deliverable::VerificationApprovalIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::deliverable::approve_verification(tx, u, &id, &checkpoint, b))
}

async fn delivery_evidence_options(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    Q(query): Q<service::deliverable::ReferenceOptionsQuery>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::deliverable::evidence_reference_options(tx, &c.user, &id, query)).await)
}

async fn deliverable_submission_context(State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>) -> Response {
    private_json_response(s.store.read(move |tx| service::deliverable::submission_context(tx, &c.user, &id)).await)
}

async fn preview_deliverable_submission(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(body): JsonIn<service::deliverable::DeliveryDraft>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::deliverable::preview_submission(tx, &c.user, &id, body)).await)
}

async fn submit_reviewed_delivery(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
    JsonIn(body): JsonIn<service::deliverable::ReviewedDeliveryIn>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::deliverable::submit_reviewed(tx, &c.user, &id, body)).await)
}

async fn deliverable_submission_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path((id,binding)): Path<(String,String)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::deliverable::submission_receipt(tx, &c.user, &id, &binding)).await)
}

async fn review_deliverable_revision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, revision)): Path<(String, u32)>,
    JsonIn(body): JsonIn<service::deliverable::RevisionDecisionIn>,
) -> Response {
    private_json_response(s.store.write(move |tx| service::deliverable::review_revision(tx, &c.user, &id, revision, body)).await)
}

async fn get_deliverable_revision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, revision)): Path<(String, u32)>,
) -> Response {
    private_json_response(s.store.read(move |tx| service::deliverable::get_revision(tx, &c.user, &id, revision)).await)
}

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
mod webhook_inbox;
mod workspace_access;
mod project_access_request;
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

async fn handoff_continuation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::handoffs::continuation(tx, &c.user, &org, &id)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

async fn prepare_handoff_continuation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::handoffs::PrepareContinuationIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::handoffs::prepare_continuation(tx, u, &org, &id, input))
}

async fn cancel_handoff_continuation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::handoffs::CancelContinuationIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::handoffs::cancel_continuation(tx, u, &org, &id, input))
}

async fn close_handoff_continuation(
    State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::handoffs::CancelContinuationIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::handoffs::close_continuation(tx, u, &org, &id, input))
}

async fn read_closed_handoff_continuation(
    State(s): State<PortalState>, Auth(c): Auth, Path((org, id, successor)): Path<(String, String, String)>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::handoffs::read_closed_continuation(tx, &c.user, &org, &id, &successor)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

async fn start_handoff_continuation(
    State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::handoffs::StartContinuationIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::handoffs::start_continuation(tx, u, &org, &id, input))
}

async fn finish_handoff_continuation(
    State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>,
    JsonIn(input): JsonIn<service::handoffs::FinishContinuationIn>,
) -> ApiResult {
    write!(s, c, |tx, u| service::handoffs::finish_continuation(tx, u, &org, &id, input))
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
