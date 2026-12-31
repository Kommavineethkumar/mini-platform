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
use serde::{Deserialize, Serialize};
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
    pub(crate) inner: Arc<Inner>,
}

pub(crate) struct Inner {
    /// The address people reach the portal at and who may sign up, as they are now.
    pub settings: crate::settings::Settings,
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
    /// Apps' own servers that run here for a whole workspace; off until started with `MINI_PORTAL_APP_SERVERS=1`.
    pub app_servers: Arc<crate::app_servers::AppServers>,
}

impl PortalState {
    /// The address people reach this portal at (`--public-url`, or the operator's own setting).
    pub fn public_url(&self) -> Option<String> {
        self.inner.settings.public_url()
    }

    /// Anyone may register and create orgs. Off with `--closed`, `MINI_PORTAL_CLOSED=1` or the operator's own setting.
    pub fn self_serve(&self) -> bool {
        self.inner.settings.self_serve()
    }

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

    pub fn app_servers(&self) -> &Arc<crate::app_servers::AppServers> {
        &self.inner.app_servers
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
            settings: crate::settings::Settings::new(public_url, self_serve),
            dummy_hash: Default::default(),
            limiter: Default::default(),
            recovery_limiter: RateLimiter::new(RateLimits::default()),
            relay: Default::default(),
            federation: Default::default(),
            gateway_admission: Default::default(),
            review_provider: Default::default(),
            knowledge: Arc::new(crate::knowledge::jobs::Jobs::new(knowledge_root)),
            webhook_inbox: Default::default(),
            app_servers: Default::default(),
        };
        Self {
            store,
            blobs,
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
pub(crate) fn fast_test_mode() -> bool {
    cfg!(test)
        || FAST_KDF_FOR_TESTS.load(std::sync::atomic::Ordering::Relaxed)
        || std::env::var_os("MINI_PORTAL_TEST_FAST_KDF").is_some()
}

#[cfg(debug_assertions)]
fn test_fast_argon2() -> Option<argon2::Argon2<'static>> {
    if fast_test_mode() {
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
    let settings = state.inner.clone();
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
            local || settings.settings.is_public_origin(o)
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
        .route("/orgs/{org}/members/{user}/offboard", post(offboard_member).delete(call_off_offboarding))
        .route("/orgs/{org}/members/{user}/restore", post(restore_member))
        .route("/orgs/{org}/members/{user}/password-reset", post(member_password_reset))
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
        .route("/packages/{id}/unshare", post(unshare_package))
        .route("/packages/{id}/use", get(read_app_use).post(app_opened))
        .route("/catalog", get(catalog))
        .route("/catalog/bundle", get(catalog_bundle_status))
        .route("/listings/pending", get(pending_listings))
        .route("/listings/{id}/decide", post(decide_listing))
        .route("/listings/{id}/withdraw", post(withdraw_listing))
        .route("/listings/{id}/vibe", post(answer_vibe))
        .route("/vibe", get(vibe_place))
        .route("/orgs/{org}/vibe/work", get(vibe_work))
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
        .route("/orgs/{org}/policies/{area}", put(put_policy).patch(patch_policy))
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
        .route("/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}/past", get(collab_past_read).delete(collab_past_forget))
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
        .route("/orgs/{org}/conversations/search", get(search_messages))
        .route("/orgs/{org}/conversations/questions", get(asked_questions))
        .route("/orgs/{org}/conversations/{id}", get(get_conversation).patch(rename_conversation))
        .route("/orgs/{org}/conversations/{id}/messages", get(conversation_messages).post(send_message))
        .route("/orgs/{org}/conversations/{id}/messages/receipts/{client_id}", get(conversation_message_receipt))
        .route("/orgs/{org}/conversations/{id}/reactions", get(conversation_reactions))
        .route("/orgs/{org}/conversations/{id}/pins", get(conversation_pins))
        .route("/orgs/{org}/conversations/{id}/messages/{message}/pin", post(pin_message))
        .route("/orgs/{org}/conversations/{id}/messages/{message}", get(conversation_message).patch(correct_message).delete(take_back_message))
        .route("/orgs/{org}/conversations/{id}/messages/{message}/reactions", post(react_to_message))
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
        .merge(crate::app_servers::routes())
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
            axum::routing::put(update_page).delete(revoke_snapshot).layer(DefaultBodyLimit::max(4 * 1024 * 1024)),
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
        .route("/workspaces/{ws}/board/deleted", get(ws_deleted_tasks))
        .route("/workspaces/{ws}/tasks", post(create_ws_task))
        .route("/workspaces/{ws}/workshop-publication", post(publish_ws_workshop))
        .route("/workspaces/{ws}/workshop-publication/{key}", get(read_ws_workshop_receipt))
        .route(
            "/projects/{p}/board",
            get(project_board).put(put_project_board),
        )
        .route("/projects/{p}/board/deleted", get(project_deleted_tasks))
        .route("/projects/{p}/tasks", post(create_project_task))
        .route("/projects/{p}/workshop-publication", post(publish_project_workshop))
        .route("/projects/{p}/workshop-publication/{key}", get(read_project_workshop_receipt))
        .route("/orgs/{org}/tasks", get(org_tasks))
        .route("/orgs/{org}/tasks/given", get(tasks_given))
        .route(
            "/tasks/{id}",
            get(get_task).patch(patch_task).delete(delete_task),
        )
        .route("/tasks/{id}/deletion-review", get(preview_task_delete).post(delete_reviewed_task))
        .route("/tasks/{id}/restore", post(restore_task))
        .route("/tasks/{id}/deleted", axum::routing::delete(forget_deleted_task))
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
        .route("/tasks/{id}/comments/read", post(read_task_comments))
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
        .route("/setup", get(crate::setup_page::status))
        .route("/admin/settings", get(admin_settings).patch(admin_patch_settings))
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
        .merge(announcements::routes())
        .merge(app_keeping::routes())
        .merge(builder_starters::routes())
        .merge(time_away::routes())
        .merge(workspace_access::routes())
        .merge(profiles::routes())
        .merge(thanks::routes())
        .merge(project_access_request::routes())
        .merge(project_shares::routes())
        .merge(p32_document_review::routes())
        .merge(knowledge::routes())
        .merge(message_later::routes())
        .merge(message_polls::routes())
        .merge(webhook_inbox::routes(&state))
        .merge(crate::federation::share::api())
        .merge(crate::federation::partner_orders::api())
        .fallback(not_found)
        .layer(middleware::from_fn_with_state(state.clone(), crate::guest_view::hide_addresses))
        .layer(middleware::from_fn(crate::packed::pack_large_answers));

    Router::new()
        .route("/", get(crate::setup_page::front))
        .merge(crate::setup_page::routes())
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
        json!({"ok": true, "service": "mini-portal", "version": env!("CARGO_PKG_VERSION"), "api": "v1",
            // `listing.people`: a listing can name who it is for. A Mini must see it here before it names anyone, because an older
            // Portal would ignore the names and share with everyone.
            // `policy.keys`: one key of a policy can be changed by itself (`PATCH /orgs/{org}/policies/{area}`), which Settings needs.
            // `listing.vibe`: it knows the vibe check, so a Mini may send one with a share.
            // `app.use`: it counts how many people open a shared app, and tells its publisher.
            // `app.keeping`: a shared app can change hands and be retired.
            "features": ["listing.people", "policy.keys", "listing.vibe", "app.keeping", "app.use"]}),
    )
}

async fn ready(State(s): State<PortalState>) -> (StatusCode, [(HeaderName, &'static str); 1], Json<Value>) {
    let probe = s.store.write(|_| Ok(()));
    let ok = matches!(tokio::time::timeout(std::time::Duration::from_secs(1), probe).await, Ok(Ok(())));
    let status = if ok { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE };
    (status, [(axum::http::header::CACHE_CONTROL, "no-store")], Json(json!({"ok": ok})))
}

/// Runs `f(tx, user)` in a read or write transaction and encodes the result as JSON.
macro_rules! tx_json {
    ($op:ident, $state:expr, $caller:expr, |$tx:ident, $u:ident| $body:expr) => {{
        let user = $caller.user.clone();
        let v = $state
            .store
            .$op(move |$tx| {
                let $u = &user;
                $body
            })
            .await?;
        Ok(Json(as_value(v)?))
    }};
}

/// `v` as JSON. Most reads answer a [`Value`] already: that one is passed on, since `to_value` would copy every part of it.
fn as_value<T: Serialize + 'static>(v: T) -> Result<Value, MiniError> {
    let mut v = Some(v);
    if let Some(already) = (&mut v as &mut dyn std::any::Any).downcast_mut::<Option<Value>>().and_then(Option::take) {
        return Ok(already);
    }
    serde_json::to_value(v).map_err(|e| MiniError::internal(e.to_string()))
}

#[cfg(test)]
#[test]
fn an_answer_that_is_json_already_is_passed_on_and_not_copied() {
    let v = json!({"tasks": ["a long title"]});
    let at = v["tasks"].as_array().unwrap().as_ptr();
    assert_eq!(as_value(v).unwrap()["tasks"].as_array().unwrap().as_ptr(), at);
    assert_eq!(as_value(Value::Null).unwrap(), Value::Null);
    assert_eq!(as_value(vec![Some("a"), None]).unwrap(), json!(["a", null]));
}
macro_rules! write {
    ($state:expr, $caller:expr, |$tx:ident, $u:ident| $body:expr) => {
        tx_json!(write, $state, $caller, |$tx, $u| $body)
    };
}
macro_rules! read {
    ($state:expr, $caller:expr, |$tx:ident, $u:ident| $body:expr) => {
        tx_json!(read, $state, $caller, |$tx, $u| $body)
    };
}

macro_rules! tx_handler_item {
    ($(#[$meta:meta])* read $name:ident ($($params:tt)*) |$tx:ident, $u:ident| $body:expr) => {
        $(#[$meta])*
        async fn $name(State(s): State<PortalState>, Auth(c): Auth, $($params)*) -> ApiResult {
            read!(s, c, |$tx, $u| $body)
        }
    };
    ($(#[$meta:meta])* write $name:ident ($($params:tt)*) |$tx:ident, $u:ident| $body:expr) => {
        $(#[$meta])*
        async fn $name(State(s): State<PortalState>, Auth(c): Auth, $($params)*) -> ApiResult {
            write!(s, c, |$tx, $u| $body)
        }
    };
    ($(#[$meta:meta])* private_read $name:ident ($($params:tt)*) |$tx:ident, $u:ident| $body:expr) => {
        $(#[$meta])*
        async fn $name(State(s): State<PortalState>, Auth(c): Auth, $($params)*) -> Response {
            private_json_response(s.store.read(move |$tx| { let $u = &c.user; $body }).await)
        }
    };
    ($(#[$meta:meta])* private_write $name:ident ($($params:tt)*) |$tx:ident, $u:ident| $body:expr) => {
        $(#[$meta])*
        async fn $name(State(s): State<PortalState>, Auth(c): Auth, $($params)*) -> Response {
            private_json_response(s.store.write(move |$tx| { let $u = &c.user; $body }).await)
        }
    };
}

/// Declares thin Axum handlers that extract `State(s)`, `Auth(c)`, and optional extractors,
/// then run a single `read!`, `write!`, or `private_json_response` store transaction.
/// `apps=1`: rows about shared apps too; `keeping=1`: who looks after them, and retired ones, too; `news=1`: announcements too; `away=1`: who asks the caller to cover too; `shares=1`: projects offered to them too. An older Mini does not ask, since it would show them as something else.
#[derive(serde::Deserialize, Default)]
struct InboxQ {
    apps: Option<String>,
    keeping: Option<String>,
    news: Option<String>,
    away: Option<String>,
    shares: Option<String>,
}

macro_rules! tx_handlers {
    ($($(#[$meta:meta])* $kind:ident $name:ident ($($params:tt)*) |$tx:ident, $u:ident| $body:expr;)*) => {
        $(tx_handler_item!($(#[$meta])* $kind $name ($($params)*) |$tx, $u| $body);)*
    };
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
    let closed = !s.self_serve();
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
    if let Err(limited) = limiter.login_attempt(&account) { return limited.into_response(); }
    // Reject malformed credentials and wrong codes before consuming an Argon2 worker.
    if account.len() > 254 || account.is_empty() || b.code.len() > 128 ||
        b.code.chars().filter(|c| c.is_ascii_alphanumeric()).count() != 25 {
        return ApiError(crate::recovery::invalid()).into_response();
    }
    let key = account.clone();
    let code = b.code.clone();
    match s.store.read(move |tx| crate::recovery::validate(tx, &key, &code)).await {
        Ok(()) => {}
        Err(e) => return ApiError(e).into_response(),
    }
    let hash = match hash_password(b.password).await {
        Ok(h) => h,
        Err(e) => { limiter.login_undecided(&account); return ApiError(e).into_response(); }
    };
    let key = account.clone();
    let result = s.store.write(move |tx| crate::recovery::redeem(tx, &key, &b.code, &hash)).await;
    match result {
        Ok(()) => { limiter.login_succeeded(&account); Json(json!({"ok": true})).into_response() }
        Err(e) => ApiError(e).into_response(),
    }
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
    if let Err(limited) = s.inner.limiter.login_attempt(&account) {
        return limited.into_response();
    }
    match login_inner(&s, b).await {
        Ok(v) => {
            s.inner.limiter.login_succeeded(&account);
            v.into_response()
        }
        Err(e) => {
            if e.0.code != ErrorCode::Unauthenticated {
                s.inner.limiter.login_undecided(&account);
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
    let (user, token, device) = s
        .store
        .write(move |tx| {
            // Password may have been reset while Argon2 verification was running.
            let current = tx.user_by_email(&user.email)?;
            if !current.as_ref().is_some_and(|(u, h)| u.id == user.id && h == &hash) {
                return Err(MiniError::new(ErrorCode::Unauthenticated, "Email or password is incorrect."));
            }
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

/// The stored hash that `password` matches, or `None` when it is wrong.
async fn verify_account_password(s: &PortalState, email: &str, password: String) -> Result<Option<String>, Response> {
    let account = email.trim().to_ascii_lowercase();
    if let Err(limited) = s.inner.limiter.login_attempt(&account) {
        return Err(limited.into_response());
    }
    let key = account.clone();
    let checked = async {
        let Some((_, hash)) = s.store.read(move |tx| tx.user_by_email(&key)).await? else {
            return Err(MiniError::new(ErrorCode::Unauthenticated, "Sign in to continue."));
        };
        Ok(verify_password(password, hash.clone()).await?.then_some(hash))
    };
    let matched = checked.await.map_err(|e| {
        s.inner.limiter.login_undecided(&account);
        ApiError(e).into_response()
    })?;
    if matched.is_some() {
        s.inner.limiter.login_succeeded(&account);
    }
    Ok(matched)
}

/// Whether `password` is the signed-in account's password. Creates no device or token and writes no
/// audit row. It shares the account's login failure budget with `login`, so it cannot be used to
/// guess faster than `login` allows.
async fn verify_password_route(
    State(s): State<PortalState>,
    Auth(c): Auth,
    JsonIn(b): JsonIn<VerifyPasswordIn>,
) -> Response {
    match verify_account_password(&s, &c.user.email, b.password).await {
        Ok(matched) => Json(json!({"valid": matched.is_some()})).into_response(),
        Err(resp) => resp,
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
    headers: HeaderMap,
    JsonIn(b): JsonIn<ChangePasswordIn>,
) -> Response {
    let wrong = || MiniError::new(ErrorCode::Unauthenticated, "Your current password is incorrect.");
    let verified = match verify_account_password(&s, &c.user.email, b.current_password).await {
        Ok(Some(hash)) => hash,
        Ok(None) => return ApiError(wrong()).into_response(),
        Err(resp) => return resp,
    };
    let hash = match hash_password(b.new_password).await {
        Ok(h) => h,
        Err(e) => return ApiError(e).into_response(),
    };
    let raw = bearer_token(&headers).unwrap_or_default();
    let changed = s
        .store
        .write(move |tx| {
            // Another session may have changed or reset the password, or signed this one out, while Argon2 was running.
            let caller = caller_in_tx(tx, &raw, &c)?;
            if !tx.user_by_email(&caller.user.email)?.is_some_and(|(u, current)| u.id == caller.user.id && current == verified) {
                return Err(wrong());
            }
            service::change_password(tx, &caller, &hash)
        })
        .await;
    match changed {
        Ok(v) => Json(v).into_response(),
        Err(e) => ApiError(e).into_response(),
    }
}

/// The caller of a request, looked up again inside the write that acts for them. The extractor may answer from the
/// auth cache; a session that expired or was signed out since then must not change a password or end other sessions.
fn caller_in_tx(tx: &mut crate::store::Tx<'_>, raw: &str, expected: &Caller) -> MiniResult<Caller> {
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

tx_handlers! {
    read list_orgs() |tx, u| orgs::list_my_orgs(tx, u);
}
async fn create_org(
    State(s): State<PortalState>,
    Auth(c): Auth,
    JsonIn(b): JsonIn<CreateOrgIn>,
) -> ApiResult {
    let self_serve = s.self_serve();
    write!(s, c, |tx, u| {
        let o = orgs::create_org(tx, u, &b.name, b.slug.as_deref(), self_serve)?;
        orgs::get_org(tx, u, &o.id)
    })
}

tx_handlers! {
    read get_org(Path(org): Path<String>) |tx, u| orgs::get_org(tx, u, &org);
    write patch_org(Path(org): Path<String>, JsonIn(b): JsonIn<orgs::OrgPatch>) |tx, u| orgs::patch_org(tx, u, &org, b);
    read get_member(Path((org, user_id)): Path<(String, String)>) |tx, u| orgs::get_member(tx, u, &org, &user_id);
    read list_members(Path(org): Path<String>, Q(q): Q<orgs::MembersQuery>) |tx, u| orgs::list_members(tx, u, &org, &q);
}

#[derive(Deserialize, Default)]
struct PeopleQ {
    q: Option<String>,
    cursor: Option<String>,
    limit: Option<usize>,
}

tx_handlers! {
    read list_people(Path(org): Path<String>, Q(q): Q<PeopleQ>) |tx, u| people::list_people(tx, u, &org, q.q.as_deref(), q.cursor.as_deref().filter(|c| !c.is_empty()), q.limit);
    read get_network(Path(org): Path<String>) |tx, u| service::network::network(tx, u, &org);
    write patch_member(Path((org, user)): Path<(String, String)>, JsonIn(b): JsonIn<people::MemberPatch>) |tx, u| people::patch_member(tx, u, &org, &user, b);
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OffboardIn {
    #[serde(default)]
    transfer_to: Option<String>,
    #[serde(default)]
    at: Option<i64>,
}

tx_handlers! {
    write offboard_member(Path((org, user)): Path<(String, String)>, JsonIn(b): JsonIn<OffboardIn>) |tx, u| orgs::offboard( tx, u, &org, &user, b.transfer_to.as_deref().filter(|t| !t.is_empty()), b.at );
    write call_off_offboarding(Path((org, user)): Path<(String, String)>) |tx, u| orgs::call_off_offboarding(tx, u, &org, &user);
    write restore_member(Path((org, user)): Path<(String, String)>) |tx, u| orgs::restore_member(tx, u, &org, &user);
    write member_password_reset(Path((org, user)): Path<(String, String)>) |tx, u| orgs::issue_member_password_reset(tx, u, &org, &user);
    write delete_member(Path((org, user)): Path<(String, String)>) |tx, u| orgs::remove_member(tx, u, &org, &user);
    read list_invites(Path(org): Path<String>) |tx, u| orgs::list_invites(tx, u, &org);
    private_read get_invite_operation(Path((org, operation)): Path<(String, String)>) |tx, u| orgs::get_invite_operation(tx, u, &org, &operation);
    private_read get_invite_replacement(Path((org, id)): Path<(String, String)>) |tx, u| orgs::get_invite_replacement(tx, u, &org, &id);
}

async fn create_invite(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<orgs::InviteIn>,
) -> ApiResult {
    let url = s.public_url();
    write!(s, c, |tx, u| orgs::create_invite(
        tx,
        u,
        &org,
        b,
        url.as_deref()
    ))
}

async fn replace_invite(
    State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>,
) -> ApiResult<Response> {
    let url = s.public_url();
    let value = s.store.write(move |tx| orgs::replace_invite(tx, &c.user, &org, &id, url.as_deref())).await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(value)).into_response())
}

tx_handlers! {
    write revoke_invite(Path((org, id)): Path<(String, String)>) |tx, u| orgs::revoke_invite(tx, u, &org, &id);
}

#[derive(Deserialize)]
struct TokenIn {
    token: String,
}

tx_handlers! {
    write accept_invite(JsonIn(b): JsonIn<TokenIn>) |tx, u| orgs::accept_invite(tx, u, &b.token);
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

tx_handlers! {
    read list_workspaces(Path(org): Path<String>) |tx, u| orgs::list_workspaces(tx, u, &org);
    write create_workspace(Path(org): Path<String>, JsonIn(b): JsonIn<NameIn>) |tx, u| { let w = orgs::create_workspace(tx, u, &org, &b.name, b.slug.as_deref())?; orgs::get_workspace(tx, u, &w.id) };
    read get_workspace(Path(ws): Path<String>) |tx, u| orgs::get_workspace(tx, u, &ws);
    write patch_workspace(Path(ws): Path<String>, JsonIn(b): JsonIn<orgs::WorkspacePatch>) |tx, u| orgs::patch_workspace(tx, u, &ws, b);
    write delete_workspace(Path(ws): Path<String>) |tx, u| orgs::delete_workspace(tx, u, &ws);
    read ws_members(Path(ws): Path<String>) |tx, u| orgs::scope_members( tx, u, MemberScope::Workspace, &ws );
    write put_ws_members(Path(ws): Path<String>, JsonIn(b): JsonIn<orgs::MembersIn>) |tx, u| orgs::put_scope_members( tx, u, MemberScope::Workspace, &ws, b );
    read list_projects(Path(ws): Path<String>) |tx, u| orgs::list_projects(tx, u, &ws);
    write create_project(Path(ws): Path<String>, JsonIn(b): JsonIn<orgs::ProjectCreateIn>) |tx, u| { let p = orgs::create_project_with_metadata(tx, u, &ws, b)?; orgs::get_project(tx, u, &p.id) };
    read get_project(Path(p): Path<String>) |tx, u| orgs::get_project(tx, u, &p);
    read workspace_project_summaries(Path(ws): Path<String>) |tx, u| service::project_management::workspace_project_summaries(tx, u, &ws);
    read preview_project_export(Path(p): Path<String>) |tx, u| service::project_transfer::preview(tx, u, &p);
    write export_project(Path(p): Path<String>, JsonIn(b): JsonIn<service::project_transfer::ExportIn>) |tx, u| service::project_transfer::export(tx, u, &p, b);
}
async fn import_project(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(ws): Path<String>,
    JsonIn(b): JsonIn<service::project_transfer::ImportIn>,
) -> ApiResult {
    let url = s.public_url();
    write!(s, c, |tx, u| service::project_transfer::import(
        tx,
        u,
        &ws,
        b,
        url.as_deref()
    ))
}

tx_handlers! {
    read project_summary(Path(p): Path<String>) |tx, u| service::project_management::project_summary_by_id(tx, u, &p);
    read project_search(Path(p): Path<String>, Q(q): Q<service::project_search::ProjectSearchQ>) |tx, u| service::project_search::search(tx, u, &p, &q);
    read list_workspace_milestones(Path(ws): Path<String>) |tx, u| service::project_management::list_workspace_milestones(tx, u, &ws);
    write create_workspace_milestone(Path(ws): Path<String>, JsonIn(b): JsonIn<service::project_management::MilestoneIn>) |tx, u| service::project_management::create_workspace_milestone(tx, u, &ws, b);
    read list_project_milestones(Path(p): Path<String>) |tx, u| service::project_management::list_project_milestones(tx, u, &p);
    write create_project_milestone(Path(p): Path<String>, JsonIn(b): JsonIn<service::project_management::MilestoneIn>) |tx, u| service::project_management::create_project_milestone(tx, u, &p, b);
    write patch_milestone(Path(id): Path<String>, JsonIn(b): JsonIn<service::project_management::MilestonePatch>) |tx, u| service::project_management::patch_milestone( tx, u, &id, b );
    read list_portfolios(Path(org): Path<String>) |tx, u| service::portfolio::list_portfolios(tx, u, &org);
    write create_portfolio(Path(org): Path<String>, JsonIn(b): JsonIn<service::portfolio::PortfolioIn>) |tx, u| service::portfolio::create_portfolio(tx, u, &org, b);
    read read_portfolio(Path(id): Path<String>) |tx, u| service::portfolio::read_portfolio(tx, u, &id);
    private_read portfolio_goal_options(Path(id): Path<String>, Q(query): Q<service::portfolio::goal_change::OptionsQuery>) |tx, u| service::portfolio::goal_change::options(tx, u, &id, query);
    private_read preview_portfolio_goal_change(Path(id): Path<String>, JsonIn(body): JsonIn<service::portfolio::goal_change::Draft>) |tx, u| service::portfolio::goal_change::preview(tx, u, &id, body);
    private_write submit_portfolio_goal(Path(id): Path<String>, JsonIn(body): JsonIn<service::portfolio::goal_change::Submit>) |tx, u| service::portfolio::goal_change::submit(tx, u, &id, body);
    private_read read_latest_portfolio_goal_proposal(Path((id, ws)): Path<(String, String)>) |tx, u| service::portfolio::goal_change::latest(tx, u, &id, &ws);
    private_read portfolio_goal_review_status(Path((id, ws, revision)): Path<(String, String, i64)>) |tx, u| { use service::portfolio::goal_change::team_review as review; review::sender_status(tx, u, &id, &ws, revision) };
    private_read read_portfolio_goal_proposal(Path((id, ws, revision)): Path<(String, String, i64)>) |tx, u| service::portfolio::goal_change::read(tx, u, &id, &ws, revision);
    private_read read_portfolio_goal_receipt(Path((id, ws, request)): Path<(String, String, String)>, Q(query): Q<service::portfolio::goal_change::ReceiptQuery>) |tx, u| service::portfolio::goal_change::receipt(tx, u, &id, &ws, &request, query);
    private_read preview_portfolio_goal_review_share(Path((id, ws, rev, recipient)): Path<(String, String, i64, String)>) |tx, u| { use service::portfolio::goal_change::team_review as review; review::preview(tx, u, review::Exact { portfolio: &id, requester: &ws, revision: rev, recipient: &recipient }) };
    private_write send_portfolio_goal_review_share(Path((id, ws, rev, recipient)): Path<(String, String, i64, String)>, JsonIn(body): JsonIn<service::portfolio::goal_change::team_review::Confirm>) |tx, u| { use service::portfolio::goal_change::team_review as review; review::send(tx, u, review::Exact { portfolio: &id, requester: &ws, revision: rev, recipient: &recipient }, body) };
    private_read list_received_goal_reviews(Path(recipient): Path<String>, Q(query): Q<service::portfolio::goal_change::team_review::DirectoryQuery>) |tx, u| service::portfolio::goal_change::team_review::directory(tx, u, &recipient, query);
    private_read read_received_goal_review(Path((recipient, id)): Path<(String, String)>) |tx, u| service::portfolio::goal_change::team_review::received(tx, u, &recipient, &id);
    private_read preview_goal_acceptance_hold(Path((recipient, id, order)): Path<(String, String, String)>) |tx, u| { use service::portfolio::goal_change::team_review::holds; holds::preview(tx, u, &recipient, &id, &order) };
    private_write place_goal_acceptance_hold(Path((recipient, id, order)): Path<(String, String, String)>, JsonIn(input): JsonIn<service::portfolio::goal_change::team_review::holds::Confirm>) |tx, u| { use service::portfolio::goal_change::team_review::holds; holds::place(tx, u, &recipient, &id, &order, input) };
    private_read read_placed_goal_hold(Path((recipient, id, order, binding)): Path<(String, String, String, String)>) |tx, u| { use service::portfolio::goal_change::team_review::holds; holds::placed_receipt(tx, u, &recipient, &id, &order, &binding) };
    private_read read_goal_hold_receipt(Path((order, id)): Path<(String, String)>) |tx, u| { use service::portfolio::goal_change::team_review::holds; holds::read_receipt(tx, u, &order, &id) };
    private_write release_goal_acceptance_hold(Path((order, id)): Path<(String, String)>) |tx, u| { use service::portfolio::goal_change::team_review::holds; holds::release(tx, u, &order, &id) };
    private_write decide_received_goal_review(Path((recipient, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::portfolio::goal_change::team_review::Decide>) |tx, u| service::portfolio::goal_change::team_review::decide(tx, u, &recipient, &id, input);
    write review_portfolio(Path(id): Path<String>, JsonIn(input): JsonIn<service::portfolio::ReviewIn>) |tx, u| service::portfolio::record_review(tx, u, &id, input);
    write share_portfolio_item(Path(id): Path<String>, JsonIn(b): JsonIn<service::portfolio::ShareIn>) |tx, u| service::portfolio::share_item(tx, u, &id, b);
    write withdraw_portfolio_share(Path((id, share)): Path<(String, String)>) |tx, u| service::portfolio::withdraw_share(tx, u, &id, &share);
    write add_portfolio_dependency(Path(id): Path<String>, JsonIn(b): JsonIn<service::portfolio::DependencyIn>) |tx, u| service::portfolio::add_dependency(tx, u, &id, b);
    write delete_milestone(Path(id): Path<String>) |tx, u| service::project_management::delete_milestone( tx, u, &id );
}

#[derive(Debug, Deserialize, Default)]
struct ProjectUpdatesQ {
    limit: Option<i64>,
    /// Only those from before this time (ms).
    before: Option<i64>,
    /// With `before`: the update of that very time to go on after, so that none posted in the same moment is passed over.
    #[serde(rename = "beforeId")]
    before_id: Option<String>,
}

tx_handlers! {
    read list_project_updates(Path(p): Path<String>, Q(q): Q<ProjectUpdatesQ>) |tx, u| service::project_management::list_project_updates(tx, u, &p, q.limit, q.before.map(|at| (at, q.before_id.as_deref().unwrap_or(""))));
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

tx_handlers! {
    read read_checkin_operation(Path((p, operation)): Path<(String, String)>) |tx, u| service::project_management::read_checkin_operation(tx, u, &p, &operation);
    write write_checkin_operation(Path((p, operation)): Path<(String, String)>, JsonIn(input): JsonIn<service::project_management::CheckinOperationIn>) |tx, u| service::project_management::write_checkin_operation(tx, u, &p, &operation, input);
    write delete_project_update(Path(id): Path<String>) |tx, u| service::project_management::delete_project_update(tx, u, &id);
    write patch_project(Path(p): Path<String>, JsonIn(b): JsonIn<orgs::ProjectPatch>) |tx, u| orgs::patch_project(tx, u, &p, b);
    write delete_project(Path(p): Path<String>) |tx, u| orgs::delete_project(tx, u, &p);
    read project_members(Path(p): Path<String>) |tx, u| orgs::scope_members( tx, u, MemberScope::Project, &p );
    write add_ws_member(Path(ws): Path<String>, JsonIn(b): JsonIn<orgs::MemberIn>) |tx, u| orgs::add_scope_member(tx, u, MemberScope::Workspace, &ws, b);
    write remove_ws_member(Path((ws, user)): Path<(String, String)>, Q(q): Q<orgs::MemberOut>) |tx, u| orgs::remove_scope_member(tx, u, MemberScope::Workspace, &ws, &user, q.from.as_deref());
    write add_project_member(Path(p): Path<String>, JsonIn(b): JsonIn<orgs::MemberIn>) |tx, u| orgs::add_scope_member(tx, u, MemberScope::Project, &p, b);
    write remove_project_member(Path((p, user)): Path<(String, String)>, Q(q): Q<orgs::MemberOut>) |tx, u| orgs::remove_scope_member(tx, u, MemberScope::Project, &p, &user, q.from.as_deref());
    write put_project_members(Path(p): Path<String>, JsonIn(b): JsonIn<orgs::MembersIn>) |tx, u| orgs::put_scope_members( tx, u, MemberScope::Project, &p, b );
    read project_access(Path(p): Path<String>) |tx, u| service::project_access::access(tx, u, &p);
    read preview_project_access(Path(p): Path<String>, JsonIn(b): JsonIn<service::project_access::Change>) |tx, u| service::project_access::preview(tx, u, &p, b);
    write apply_project_access(Path(p): Path<String>, JsonIn(b): JsonIn<service::project_access::ApplyIn>) |tx, u| service::project_access::apply(tx, u, &p, b);
    read my_access_notices() |tx, u| service::project_access::my_notices(tx, u);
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
    people: Option<Vec<String>>,
    vibe: Option<service::vibe::VibeIn>,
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
        people,
        vibe,
    })
}

async fn upload_package(
    State(s): State<PortalState>,
    Auth(c): Auth,
    mut mp: Multipart,
) -> ApiResult {
    let (mut file, mut scope_kind, mut scope_id, mut availability, mut people, mut vibe) = (None, None, None, None, None, None);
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
            "scopeKind" | "scopeId" | "availability" | "people" | "vibe" => {
                let t = field
                    .text()
                    .await
                    .map_err(|e| MiniError::invalid(format!("bad upload: {e}")))?;
                let t = t.trim().to_string();
                match name.as_str() {
                    "scopeKind" => scope_kind = Some(t),
                    "scopeId" => scope_id = Some(t),
                    // user ids separated by commas: who in the workspace or project it is for
                    "people" => people = Some(t.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect()),
                    // the vibe check whoever shares it ran, as JSON (service/vibe.rs)
                    "vibe" => vibe = Some(serde_json::from_str(&t).map_err(|e| MiniError::invalid(format!("bad vibe check: {e}")))?),
                    _ => availability = Some(t),
                }
            }
            _ => {}
        }
    }
    let bytes =
        file.ok_or_else(|| MiniError::invalid("Attach the .minipkg as the 'file' field."))?;
    let input = publish_in(scope_kind.as_deref(), scope_id, availability.as_deref(), people, vibe)?;
    Ok(Json(publish_bytes(&s, &c.user, bytes, input).await?))
}

tx_handlers! {
    read get_package(Path(id): Path<String>) |tx, u| packages::get_package(tx, u, &id);
    read list_versions(Path(id): Path<String>) |tx, u| packages::list_versions(tx, u, &id);
    read read_app_use(Path(id): Path<String>) |tx, u| service::app_use::read_now(tx, u, &id);
    write app_opened(Path(id): Path<String>) |tx, u| service::app_use::opened_now(tx, u, &id);
    write unshare_package(Path(id): Path<String>, JsonIn(b): JsonIn<service::app_sharing::StopIn>) |tx, u| service::app_sharing::stop(tx, u, &id, b);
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
    #[serde(default)]
    people: Option<Vec<String>>,
    #[serde(default)]
    vibe: Option<service::vibe::VibeIn>,
}

async fn request_listing(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((id, v)): Path<(String, String)>,
    JsonIn(b): JsonIn<ListingIn>,
) -> ApiResult {
    let input = publish_in(Some(&b.scope_kind), b.scope_id, b.availability.as_deref(), b.people, b.vibe)?;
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

tx_handlers! {
    /// Where imported apps came from, and (operator only) the last bundle import with its reason.
    read catalog_bundle_status() |tx, u| crate::catalog_bundle::import::status(tx, u);
}

// ---------------------------------------------------------------- staged rollouts

tx_handlers! {
    read list_rollouts(Path(org): Path<String>) |tx, u| rollouts::list(tx, u, &org);
    write create_rollout(Path(org): Path<String>, JsonIn(b): JsonIn<rollouts::CreateIn>) |tx, u| rollouts::create(tx, u, &org, b);
    read get_rollout(Path(id): Path<String>) |tx, u| rollouts::get(tx, u, &id);
    write report_rollout_check(Path(id): Path<String>, JsonIn(b): JsonIn<rollouts::CheckIn>) |tx, u| rollouts::report_check(tx, u, &id, b);
    private_read read_rollout_promotion_receipt(Path(id): Path<String>, Q(query): Q<rollouts::PromotionReceiptQuery>) |tx, u| rollouts::read_promotion_receipt(tx, u, &id, query);
    private_read read_rollout_promotion_attempt(Path(id): Path<String>, Q(query): Q<rollouts::PromotionAttemptReview>) |tx, u| rollouts::promotion_attempt_outcome(tx, u, &id, query, false);
    private_write close_rollout_promotion_attempt(Path(id): Path<String>, JsonIn(input): JsonIn<rollouts::PromotionAttemptReview>) |tx, u| rollouts::promotion_attempt_outcome(tx, u, &id, input, true);
    /// `promote`, `pause`, `resume`, `stop` or `rollback`, with an optional `{"note": ...}`.
    write change_rollout_stage(Path((id, action)): Path<(String, String)>, JsonIn(b): JsonIn<rollouts::StageIn>) |tx, u| rollouts::change_stage(tx, u, &id, &action, b);
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VibeQ {
    scope_kind: String,
    scope_id: String,
    #[serde(default)]
    style: Option<String>,
}

#[derive(Deserialize, Default)]
struct PendingQ {
    org: Option<String>,
    scope: Option<String>,
    project: Option<String>,
}

tx_handlers! {
    read pending_listings(Q(q): Q<PendingQ>) |tx, u| packages::pending( tx, u, q.org.as_deref(), q.scope.as_deref(), q.project.as_deref() );
    write decide_listing(Path(id): Path<String>, JsonIn(b): JsonIn<packages::DecideIn>) |tx, u| packages::decide(tx, u, &id, b);
    write answer_vibe(Path(id): Path<String>, JsonIn(b): JsonIn<service::vibe::AnswerIn>) |tx, u| service::vibe::answer(tx, u, &id, b);
    read vibe_work(Path(org): Path<String>) |tx, u| service::vibe::work(tx, u, &org);
    read vibe_place(Q(q): Q<VibeQ>) |tx, u| service::vibe::place(tx, u, &q.scope_kind, &q.scope_id, q.style.as_deref());
    write withdraw_listing(Path(id): Path<String>) |tx, u| packages::withdraw(tx, u, &id);
}

#[derive(Deserialize, Default)]
struct StatusQ {
    status: Option<String>,
}

tx_handlers! {
    read org_listings(Path(org): Path<String>, Q(q): Q<StatusQ>) |tx, u| packages::org_listings( tx, u, &org, q.status.as_deref() );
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

tx_handlers! {
    read list_templates(Path(org): Path<String>) |tx, u| admin::list_templates(tx, u, &org);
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

tx_handlers! {
    read read_template_creation(Path((org, operation)): Path<(String, String)>) |tx, u| admin::read_template_creation(tx, u, &org, &operation);
    write write_template_creation(Path((org, operation)): Path<(String, String)>, JsonIn(input): JsonIn<admin::TemplateCreationIn>) |tx, u| admin::write_template_creation(tx, u, &org, &operation, input);
    write close_template_creation(Path((org, operation)): Path<(String, String)>, JsonIn(input): JsonIn<admin::TemplateCreationCloseIn>) |tx, u| admin::close_template_creation(tx, u, &org, &operation, input);
    write update_template(Path(id): Path<String>, JsonIn(b): JsonIn<admin::TemplatePatch>) |tx, u| admin::update_template(tx, u, &id, b) .map(|t| json!({"template": t}));
    write delete_template(Path(id): Path<String>) |tx, u| admin::delete_template(tx, u, &id);
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReviewedTemplatePatch {
    expected_updated_at: i64,
    #[serde(flatten)]
    patch: admin::TemplatePatch,
}

tx_handlers! {
    write update_reviewed_template(Path(id): Path<String>, JsonIn(b): JsonIn<ReviewedTemplatePatch>) |tx, u| admin::update_template_at(tx, u, &id, b.patch, Some(b.expected_updated_at)) .map(|t| json!({"template": t}));
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReviewedTemplateDelete {
    expected_updated_at: i64,
}

/// Settings that are saved whole: the time of the version the writer changed. Without it nothing is checked.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SeenVersion {
    #[serde(default)]
    pub(crate) expected_updated_at: Option<i64>,
}

tx_handlers! {
    write delete_reviewed_template(Path(id): Path<String>, Q(q): Q<ReviewedTemplateDelete>) |tx, u| admin::delete_template_at(tx, u, &id, Some(q.expected_updated_at));
}

#[derive(Deserialize, Default)]
struct EffectiveQ {
    workspace: Option<String>,
}

tx_handlers! {
    read effective_template(Path(org): Path<String>, Q(q): Q<EffectiveQ>) |tx, u| admin::effective_template( tx, u, &org, q.workspace.as_deref() );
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

tx_handlers! {
    read list_workspace_skills(Path(ws): Path<String>) |tx, u| service::skills::list_scoped(tx,u,"workspace",&ws);
    write publish_workspace_skill(Path(ws): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::skills::publish_scoped(tx,u,"workspace",&ws,b);
    write retract_workspace_skill(Path((ws,name)): Path<(String,String)>) |tx, u| service::skills::retract_scoped(tx,u,"workspace",&ws,&name);
    read get_workspace_skill(Path((ws,name)): Path<(String,String)>, Q(q): Q<SkillQ>) |tx, u| service::skills::get_scoped(tx,u,"workspace",&ws,&name,q.version);
    read workspace_skill_versions(Path((ws,name)): Path<(String,String)>) |tx, u| service::skills::scoped_versions(tx,u,"workspace",&ws,&name);
    read list_project_skills(Path(p): Path<String>) |tx, u| service::skills::list_scoped(tx,u,"project",&p);
    write publish_project_skill(Path(p): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::skills::publish_scoped(tx,u,"project",&p,b);
    write retract_project_skill(Path((p,name)): Path<(String,String)>) |tx, u| service::skills::retract_scoped(tx,u,"project",&p,&name);
    read get_project_skill(Path((p,name)): Path<(String,String)>, Q(q): Q<SkillQ>) |tx, u| service::skills::get_scoped(tx,u,"project",&p,&name,q.version);
    read project_skill_versions(Path((p,name)): Path<(String,String)>) |tx, u| service::skills::scoped_versions(tx,u,"project",&p,&name);
    read list_joint_runs(Path(org): Path<String>) |tx, u| service::joint_run::list(tx, u, &org);
    private_read get_joint_run(Path((org, id)): Path<(String, String)>) |tx, u| service::joint_run::get(tx, u, &org, &id);
    write propose_joint_run(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::joint_run::propose(tx, u, &org, b);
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

tx_handlers! {
    write decline_joint_run(Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) |tx, u| service::joint_run::decline(tx, u, &org, &id, b);
    write cancel_joint_run(Path((org, id)): Path<(String, String)>) |tx, u| service::joint_run::cancel(tx, u, &org, &id);
    write attempt_joint_run(Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) |tx, u| service::joint_run::record_attempt(tx, u, &org, &id, b);
    write reconcile_joint_run(Path((org, id)): Path<(String, String)>) |tx, u| service::joint_run::reconcile(tx, u, &org, &id, None);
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

tx_handlers! {
    read list_kits(Path(org): Path<String>) |tx, u| service::kits::list(tx, u, &org);
    read get_kit(Path((org, name)): Path<(String, String)>, Q(q): Q<SkillQ>) |tx, u| service::kits::get(tx, u, &org, &name, q.version);
    read kit_versions(Path((org, name)): Path<(String, String)>) |tx, u| service::kits::versions(tx, u, &org, &name);
    write publish_kit(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::kits::publish(tx, u, &org, b);
    write retract_kit(Path((org, name)): Path<(String, String)>) |tx, u| service::kits::retract(tx, u, &org, &name);
}

#[derive(Deserialize, Default)]
struct SkillQ {
    version: Option<i64>,
}

tx_handlers! {
    read get_skill(Path((org, name)): Path<(String, String)>, Q(q): Q<SkillQ>) |tx, u| service::skills::get( tx, u, &org, &name, q.version );
    read skill_versions(Path((org, name)): Path<(String, String)>) |tx, u| service::skills::versions(tx, u, &org, &name);
    write publish_skill(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::skills::publish(tx, u, &org, b);
    write retract_skill(Path((org, name)): Path<(String, String)>) |tx, u| service::skills::retract(tx, u, &org, &name);
    private_read get_gateway(Path(org): Path<String>) |tx, u| service::gateway::get(tx, u, &org);
    write put_gateway(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::gateway::put(tx, u, &org, b);
    write meter_gateway(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::gateway::meter(tx, u, &org, b);
}
/// `GET /orgs/{org}/gateway/requests`: the gateway's decision log, scoped to what the caller's role permits.
async fn gateway_requests(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<std::collections::BTreeMap<String, String>>) -> ApiResult {
    let q = serde_json::to_value(q).unwrap_or_default();
    read!(s, c, |tx, u| service::gateway_log::list(tx, u, &org, &q))
}

tx_handlers! {
    private_read gateway_estimate_correction(Path((org, id)): Path<(String, String)>) |tx, u| service::gateway_log::estimate_correction_receipt(tx, u, &org, &id);
    private_write gateway_correct_estimate(Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::gateway_log::EstimateCorrectionIn>) |tx, u| service::gateway_log::correct_estimate(tx, u, &org, &id, input);
    private_read gateway_estimate_review(Path((org, id)): Path<(String, String)>) |tx, u| service::gateway_log::estimate_review(tx, u, &org, &id);
    private_read gateway_usage_hold_review(Path((org, id)): Path<(String, String)>) |tx, u| service::gateway_log::usage_hold_review(tx, u, &org, &id);
    private_read gateway_usage_hold_release_receipt(Path((org, id)): Path<(String, String)>) |tx, u| service::gateway_log::usage_hold_release_receipt(tx, u, &org, &id);
    private_write gateway_release_usage_hold(Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::gateway_log::UsageHoldReleaseIn>) |tx, u| service::gateway_log::release_usage_hold(tx, u, &org, &id, input);
    private_read gateway_usage_hold_charge_receipt(Path((org, id)): Path<(String, String)>) |tx, u| service::gateway_log::usage_hold_charge_receipt(tx, u, &org, &id);
    private_write gateway_book_usage_hold(Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::gateway_log::UsageHoldChargeIn>) |tx, u| service::gateway_log::book_usage_hold(tx, u, &org, &id, input);
    private_read gateway_usage_review_closure(Path((org, id, revision)): Path<(String, String, i64)>) |tx, u| service::gateway_log::usage_review_closure_receipt(tx, u, &org, &id, revision);
    private_write gateway_close_usage_review(Path((org, id, revision)): Path<(String, String, i64)>, JsonIn(input): JsonIn<service::gateway_log::UsageReviewClosureIn>) |tx, u| service::gateway_log::close_usage_review(tx, u, &org, &id, revision, input);
    /// `POST /orgs/{org}/gateway/reconcile`: what the Portal booked for one Agent run next to the run's own outcome.
    read gateway_reconcile(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::gateway_log::reconcile(tx, u, &org, &b);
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

tx_handlers! {
    read list_bots(Path(org): Path<String>) |tx, u| service::bots::list(tx, u, &org);
    write create_bot(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::bots::create(tx, u, &org, b);
    write patch_bot(Path((org, bot)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) |tx, u| service::bots::patch(tx, u, &org, &bot, b);
    write delete_bot(Path((org, bot)): Path<(String, String)>) |tx, u| service::bots::delete(tx, u, &org, &bot);
    read list_bot_members(Path(org): Path<String>) |tx, u| service::bots::members(tx, u, &org);
    write register_bot_member(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::bots::register_member(tx, u, &org, b);
}

#[derive(Deserialize)]
struct AddressQuery {
    address: String,
}

tx_handlers! {
    write unregister_bot_member(Path(org): Path<String>, Q(q): Q<AddressQuery>) |tx, u| service::bots::unregister_member(tx, u, &org, &q.address);
    read org_work(Path(org): Path<String>, Q(q): Q<tasks::work::WorkQuery>) |tx, u| tasks::work::list(tx, u, &org, &q);
    read control_room(Path(org): Path<String>) |tx, u| tasks::run_control::room(tx, u, &org);
    read get_task_control(Path(id): Path<String>) |tx, u| tasks::run_control::get(tx, u, &id);
    write pause_task_dispatch(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::run_control::PauseIn>) |tx, u| tasks::run_control::pause(tx, u, &id, b);
    write resume_task_dispatch(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::run_control::ResumeIn>) |tx, u| tasks::run_control::resume(tx, u, &id, b);
    write renew_task_work(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::work::RenewIn>) |tx, u| tasks::work::renew(tx, u, &id, b);
    read get_task_work(Path(id): Path<String>) |tx, u| tasks::work::get(tx, u, &id);
    write post_task_work(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::work::WorkIn>) |tx, u| tasks::work::transition(tx, u, &id, b);
    write decline_task_report(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::work::DeclineReportIn>) |tx, u| tasks::work::decline_report(tx, u, &id, b);
    read get_access(Path(org): Path<String>) |tx, u| service::access::get(tx, u, &org);
    write put_access(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::access::put(tx, u, &org, b);
    read list_policies(Path(org): Path<String>) |tx, u| admin::list_policies(tx, u, &org);
    write put_policy(Path((org, area)): Path<(String, String)>, Q(q): Q<SeenVersion>, JsonIn(b): JsonIn<Value>) |tx, u| admin::put_policy_draft(tx, u, &org, &area, b, q.expected_updated_at) .map(|p| json!({"policy": p}));
    write patch_policy(Path((org, area)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) |tx, u| admin::set_policy_keys(tx, u, &org, &area, b) .map(|p| json!({"policy": p}));
    write publish_policy(Path((org, area)): Path<(String, String)>, Q(q): Q<SeenVersion>) |tx, u| admin::publish_policy(tx, u, &org, &area, q.expected_updated_at) .map(|p| json!({"policy": p}));
    write create_policy_preview(Path((org, area)): Path<(String, String)>, JsonIn(b): JsonIn<crate::service::policy_preview::PreviewIn>) |tx, u| crate::service::policy_preview::create_preview(tx, u, &org, &area, b);
}

#[derive(Deserialize, Default)]
struct PreviewQ {
    team: Option<String>,
}

tx_handlers! {
    read get_policy_preview(Path((org, area, id)): Path<(String, String, String)>, Q(q): Q<PreviewQ>) |tx, u| crate::service::policy_preview::get_preview(tx, u, &org, &area, &id, q.team.as_deref());
    write publish_policy_previewed(Path((org, area, id)): Path<(String, String, String)>) |tx, u| crate::service::policy_preview::publish_previewed(tx, u, &org, &area, &id);
}

#[derive(Deserialize, Default)]
struct AuditQ {
    actor: Option<String>,
    action: Option<String>,
    target: Option<String>,
    since: Option<i64>,
    limit: Option<i64>,
}

tx_handlers! {
    read audit(Path(org): Path<String>, Q(q): Q<AuditQ>) |tx, u| admin::query_audit( tx, u, &org, q.actor, q.action, q.target, q.since, q.limit );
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

tx_handlers! {
    read list_webhooks(Path(org): Path<String>) |tx, u| service::webhooks::list(tx, u, &org);
    write create_webhook(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::webhooks::create(tx, u, &org, b);
    write patch_webhook(Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) |tx, u| service::webhooks::patch(tx, u, &org, &id, b);
    write delete_webhook(Path((org, id)): Path<(String, String)>) |tx, u| service::webhooks::delete(tx, u, &org, &id);
}
#[derive(Deserialize, Default)] struct DeliveryQ { limit: Option<i64> }
tx_handlers! {
    read webhook_deliveries(Path((org, id)): Path<(String, String)>, Q(q): Q<DeliveryQ>) |tx, u| service::webhooks::deliveries(tx, u, &org, &id, q.limit);
    write test_webhook(Path((org, id)): Path<(String, String)>) |tx, u| service::webhooks::test(tx, u, &org, &id);
}

#[derive(Deserialize, Default)] #[serde(rename_all = "camelCase")] struct AccessReviewQ { scope_kind: Option<String>, scope_id: Option<String> }
tx_handlers! {
    read list_access_reviews(Path(org): Path<String>, Q(q): Q<AccessReviewQ>) |tx, u| service::access_reviews::list(tx, u, &org, q.scope_kind.as_deref(), q.scope_id.as_deref());
    write create_access_review(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::access_reviews::create(tx, u, &org, b);
    read get_access_review(Path(id): Path<String>) |tx, u| service::access_reviews::get(tx, u, &id);
    write decide_access_review(Path((id, user)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) |tx, u| service::access_reviews::decide(tx, u, &id, &user, b);
    write close_access_review(Path(id): Path<String>) |tx, u| service::access_reviews::close(tx, u, &id);
}
async fn get_sso(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    let url = s.public_url();
    read!(s, c, |tx, u| service::oidc::get_sso(tx, u, &org, url.as_deref()))
}

async fn put_sso(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<Value>) -> ApiResult {
    let url = s.public_url();
    write!(s, c, |tx, u| service::oidc::put_sso(tx, u, &org, b, url.as_deref()))
}

tx_handlers! {
    read get_idp_mappings(Path(org): Path<String>) |tx, u| service::idp::get_mappings(tx, u, &org);
    write put_idp_mappings(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::idp::put_mappings(tx, u, &org, b);
    read get_idp_grants(Path(org): Path<String>) |tx, u| service::idp::grants(tx, u, &org);
    read idp_preview(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::idp::preview(tx, u, &org, b);
    write idp_apply(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::idp::apply(tx, u, &org, b);
    write idp_apply_reviewed(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::idp::apply_reviewed(tx, u, &org, b);
    write idp_prepare_reviewed(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::idp::prepare_reviewed(tx, u, &org, b);
    read idp_prepared_status(Path((org, event)): Path<(String, String)>) |tx, u| service::idp::prepared_status(tx, u, &org, &event);
    write idp_close_prepared(Path((org, event)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) |tx, u| service::idp::close_prepared(tx, u, &org, &event, b);
    write idp_commit_reviewed(Path(org): Path<String>, JsonIn(b): JsonIn<Value>) |tx, u| service::idp::commit_reviewed(tx, u, &org, b);
    read idp_reviewed_apply_receipt(Path((org, event)): Path<(String, String)>) |tx, u| service::idp::reviewed_apply_receipt(tx, u, &org, &event);
    write idp_reconcile_group(Path((org, group)): Path<(String, String)>, JsonIn(b): JsonIn<Value>) |tx, u| service::idp::reconcile_group(tx, u, &org, &group, b);
}

// ---------------------------------------------------------------- devices, agent requests, overview

tx_handlers! {
    read org_devices(Path(org): Path<String>) |tx, u| admin::org_devices(tx, u, &org);
    write approve_device(Path((org, id)): Path<(String, String)>) |tx, u| admin::set_device_status( tx, u, &org, &id, true );
    write revoke_device(Path((org, id)): Path<(String, String)>) |tx, u| admin::set_device_status( tx, u, &org, &id, false );
    write create_agent_request(Path(org): Path<String>, JsonIn(b): JsonIn<admin::AgentRequestIn>) |tx, u| admin::create_agent_request(tx, u, &org, b) .map(|r| json!({"request": r}));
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

tx_handlers! {
    write get_agent_request(Path(id): Path<String>) |tx, u| admin::get_agent_request(tx, u, &id);
    write decide_agent_request(Path(id): Path<String>, JsonIn(b): JsonIn<admin::AgentDecideIn>) |tx, u| admin::decide_agent_request(tx, u, &id, b) .map(|r| json!({"request": r}));
    read overview(Path(org): Path<String>) |tx, u| admin::overview(tx, u, &org);
    read admin_orgs() |tx, u| admin::admin_orgs(tx, u);
    read admin_stats() |tx, u| admin::admin_stats(tx, u);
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

async fn admin_settings(State(s): State<PortalState>, Auth(c): Auth) -> ApiResult {
    Ok(Json(crate::settings::get(&s, c.user.clone()).await?))
}

async fn admin_patch_settings(State(s): State<PortalState>, Auth(c): Auth, JsonIn(b): JsonIn<crate::settings::SettingsPatch>) -> ApiResult {
    Ok(Json(crate::settings::patch(&s, c.user.clone(), b).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HealthPolicyIn {
    backup_max_age_hours: i64,
}

tx_handlers! {
    write admin_health_policy(JsonIn(b): JsonIn<HealthPolicyIn>) |tx, u| admin::set_backup_policy(tx, u, b.backup_max_age_hours);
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

tx_handlers! {
    write admin_block_version(Path((id, v)): Path<(String, String)>, JsonIn(b): JsonIn<BlockIn>) |tx, u| admin::set_version_block( tx, u, &id, &v, true, b.note.as_deref() );
    write admin_unblock_version(Path((id, v)): Path<(String, String)>, JsonIn(b): JsonIn<BlockIn>) |tx, u| admin::set_version_block( tx, u, &id, &v, false, b.note.as_deref() );
}

// ---------------------------------------------------------------- team board

tx_handlers! {
    read ws_board(Path(ws): Path<String>, Q(f): Q<tasks::TaskFilter>) |tx, u| tasks::get_board( tx, u, &ScopeRef::Workspace(ws), &f );
    write put_ws_board(Path(ws): Path<String>, JsonIn(b): JsonIn<tasks::ColumnsIn>) |tx, u| tasks::put_columns( tx, u, &ScopeRef::Workspace(ws), b );
    write create_ws_task(Path(ws): Path<String>, JsonIn(b): JsonIn<tasks::TaskIn>) |tx, u| tasks::create_task( tx, u, &ScopeRef::Workspace(ws), b );
    read project_board(Path(p): Path<String>, Q(f): Q<tasks::TaskFilter>) |tx, u| tasks::get_board( tx, u, &ScopeRef::Project(p), &f );
    write put_project_board(Path(p): Path<String>, JsonIn(b): JsonIn<tasks::ColumnsIn>) |tx, u| tasks::put_columns( tx, u, &ScopeRef::Project(p), b );
    write create_project_task(Path(p): Path<String>, JsonIn(b): JsonIn<tasks::TaskIn>) |tx, u| tasks::create_task( tx, u, &ScopeRef::Project(p), b );
    write publish_ws_workshop(Path(ws): Path<String>, JsonIn(b): JsonIn<tasks::WorkshopPublicationIn>) |tx, u| tasks::publish_workshop(tx, u, &ScopeRef::Workspace(ws), b);
    write publish_project_workshop(Path(p): Path<String>, JsonIn(b): JsonIn<tasks::WorkshopPublicationIn>) |tx, u| tasks::publish_workshop(tx, u, &ScopeRef::Project(p), b);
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

tx_handlers! {
    read tasks_given(Path(org): Path<String>) |tx, u| tasks::given::given(tx, u, &org);
    read org_tasks(Path(org): Path<String>, Q(f): Q<tasks::TaskFilter>) |tx, u| tasks::org_tasks(tx, u, &org, &f);
    read get_task(Path(id): Path<String>) |tx, u| tasks::get_task(tx, u, &id);
    read assigned_agent_preflight(Path(id): Path<String>, JsonIn(input): JsonIn<tasks::AssignedAgentPreflightIn>) |tx, u| tasks::assigned_agent_preflight(tx, u, &id, &input);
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

tx_handlers! {
    private_read read_assigned_revision_publication(Path((id, operation)): Path<(String, String)>) |tx, u| tasks::read_assigned_revision_publication(tx, u, &id, &operation);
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

tx_handlers! {
    private_read read_assigned_revision_decision(Path((id, result, draft)): Path<(String, String, String)>) |tx, u| tasks::read_assigned_revision_decision(tx, u, &id, &result, &draft);
}
async fn decide_assigned_revision(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, result, draft)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedAgentRevisionDecisionIn>,
) -> Response {
    private_json_response(s.store.write_after_commit(move |tx| tasks::decide_assigned_revision(tx, &c.user, &id, &result, &draft, input), publish_assigned_plan_inbox_change).await)
}

tx_handlers! {
    private_read read_published_assigned_revision(Path((id, result)): Path<(String, String)>) |tx, u| tasks::read_published_assigned_revision(tx, u, &id, &result);
    private_read read_assigned_plan_revision(Path((id, operation)): Path<(String, String)>) |tx, u| tasks::read_assigned_plan_revision(tx, u, &id, &operation);
    private_write save_assigned_plan_revision(Path((id, operation)): Path<(String, String)>, JsonIn(input): JsonIn<tasks::AssignedAgentRevisionSaveIn>) |tx, u| tasks::save_assigned_plan_revision(tx, u, &id, &operation, input);
    private_read preview_assigned_plan_revision(Path((id, operation)): Path<(String, String)>, JsonIn(input): JsonIn<tasks::AssignedAgentRevisionPreviewIn>) |tx, u| tasks::preview_assigned_plan_revision(tx, u, &id, &operation, &input);
    private_read preview_assigned_plan_successor(Path((id, operation)): Path<(String, String)>, JsonIn(input): JsonIn<tasks::AssignedPlanSuccessorPreviewIn>) |tx, u| tasks::preview_assigned_plan_successor(tx, u, &id, &operation, &input);
    private_read read_assigned_plan_successor_draft(Path((id, operation, parent)): Path<(String, String, String)>) |tx, u| tasks::read_assigned_plan_successor_draft(tx, u, &id, &operation, &parent);
    private_write save_assigned_plan_successor_draft(Path((id, operation, parent)): Path<(String, String, String)>, JsonIn(input): JsonIn<tasks::AssignedPlanSuccessorSaveIn>) |tx, u| tasks::save_assigned_plan_successor_draft(tx, u, &id, &operation, &parent, input);
    private_read read_assigned_plan_successor_publication(Path((id, operation, parent)): Path<(String, String, String)>) |tx, u| tasks::read_assigned_plan_successor_publication(tx, u, &id, &operation, &parent);
}
async fn publish_assigned_plan_successor(
    State(s): State<PortalState>, Auth(c): Auth, Path((id, operation, parent)): Path<(String, String, String)>,
    JsonIn(input): JsonIn<tasks::AssignedPlanSuccessorPublishIn>,
) -> Response {
    private_json_response(s.store.write_after_commit(move |tx| tasks::publish_assigned_plan_successor(tx, &c.user, &id, &operation, &parent, input), publish_assigned_plan_inbox_change).await)
}

tx_handlers! {
    private_read read_published_assigned_successor(Path((id, original, parent)): Path<(String, String, String)>) |tx, u| tasks::read_published_assigned_successor(tx, u, &id, &original, &parent);
    private_read read_assigned_plan_successor_decision(Path((id, original, parent, child)): Path<(String, String, String, String)>) |tx, u| tasks::read_assigned_plan_successor_decision(tx, u, &id, &original, &parent, &child);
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

tx_handlers! {
    private_read read_assigned_plan_changes(Path((id, result)): Path<(String, String)>) |tx, u| tasks::read_assigned_plan_changes(tx, u, &id, &result);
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

tx_handlers! {
    write offer_review_coverage(Path(id): Path<String>, JsonIn(b): JsonIn<service::review_coverage::OfferIn>) |tx, u| service::review_coverage::offer(tx, u, &id, b);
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

tx_handlers! {
    write decide_review_coverage(Path((id, offer)): Path<(String, String)>, JsonIn(b): JsonIn<service::review_coverage::DispositionIn>) |tx, u| service::review_coverage::disposition(tx, u, &id, &offer, b);
    write accept_review_coverage(Path((id, offer)): Path<(String, String)>, JsonIn(b): JsonIn<service::review_coverage::AcceptIn>) |tx, u| service::review_coverage::accept(tx, u, &id, &offer, b);
}
async fn task_completion_receipt(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, Q(q): Q<tasks::CompletionReceiptQuery>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| tasks::completion_receipt(tx, &c.user, &id, &q)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

tx_handlers! {
    write patch_task(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::TaskPatch>) |tx, u| tasks::update_task(tx, u, &id, b);
}
async fn list_task_text_proposals(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| tasks::list_task_text_proposals(tx, &c.user, &id)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

tx_handlers! {
    write propose_task_text(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::ProposeTaskText>) |tx, u| tasks::propose_task_text(tx, u, &id, b);
}
async fn preview_task_text(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, JsonIn(b): JsonIn<tasks::PreviewTaskText>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| tasks::preview_task_text(tx, &c.user, &id, b)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

tx_handlers! {
    private_read get_task_merge_receipt(Path((id, request)): Path<(String, String)>) |tx, u| tasks::task_merge_receipt(tx, u, &id, &request);
    write apply_task_text(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::ApplyTaskText>) |tx, u| tasks::apply_task_text(tx, u, &id, b);
    write request_task_approval(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::ApprovalIn>) |tx, u| tasks::request_approval(tx, u, &id, b);
    write decide_task_approval(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::ApprovalIn>) |tx, u| tasks::decide_approval(tx, u, &id, b);
    write reject_task_approval(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::ApprovalIn>) |tx, u| tasks::reject_approval(tx, u, &id, b);
    private_read ws_deleted_tasks(Path(ws): Path<String>) |tx, u| tasks::deleted::list(tx, u, &ScopeRef::Workspace(ws));
    private_read project_deleted_tasks(Path(p): Path<String>) |tx, u| tasks::deleted::list(tx, u, &ScopeRef::Project(p));
    write restore_task(Path(id): Path<String>) |tx, u| tasks::deleted::restore(tx, u, &id);
    write forget_deleted_task(Path(id): Path<String>) |tx, u| tasks::deleted::forget(tx, u, &id);
    write delete_task(Path(id): Path<String>) |tx, u| tasks::delete_task(tx, u, &id);
    private_read preview_task_delete(Path(id): Path<String>) |tx, u| tasks::preview_task_delete(tx, u, &id);
    private_write delete_reviewed_task(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::ReviewedTaskDelete>) |tx, u| tasks::delete_reviewed_task(tx, u, &id, b);
    write move_task(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::MoveIn>) |tx, u| tasks::move_task(tx, u, &id, b);
    write add_task_dependency(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::DependencyIn>) |tx, u| tasks::add_dependency(tx, u, &id, b);
    write remove_task_dependency(Path((id, dep_id)): Path<(String, String)>) |tx, u| tasks::remove_dependency(tx, u, &id, &dep_id);
    read get_decision(Path(id): Path<String>) |tx, u| service::decisions::view(tx, u, &id);
    write suggest_decision(Path(id): Path<String>, JsonIn(b): JsonIn<service::decisions::VersionIn>) |tx, u| service::decisions::suggest(tx, u, &id, b);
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

tx_handlers! {
    write record_decision_review(Path(id): Path<String>, JsonIn(b): JsonIn<service::decisions::ReviewIn>) |tx, u| service::decisions::record_review(tx, u, &id, b.kind, &b.id);
    read task_decisions(Path(id): Path<String>) |tx, u| service::decisions::for_work(tx, u, DecisionLinkKind::Task, &id);
    /// The snapshot must belong to the org in the path; anything else is not found.
    read snapshot_decisions(Path((org, id)): Path<(String, String)>) |tx, u| { let o = service::find_org(tx, &org)?; match tx.snapshot_by_id(&id)? { Some(sn) if sn.org_id == o.id => service::decisions::for_work(tx, u, DecisionLinkKind::Snapshot, &id), _ => Err(MiniError::not_found("Not found.")), } };
    read list_task_comments(Path(id): Path<String>) |tx, u| tasks::list_comments(tx, u, &id);
    write read_task_comments(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::ReadIn>) |tx, u| tasks::read_comments(tx, u, &id, b);
    write add_task_comment(Path(id): Path<String>, JsonIn(b): JsonIn<tasks::discussion::CommentInput>) |tx, u| tasks::discussion::add(tx, u, &id, b);
    write task_reaction(Path((id,comment)): Path<(String,String)>, JsonIn(b): JsonIn<tasks::discussion::ReactionInput>) |tx, u| tasks::discussion::react(tx,u,&id,&comment,b);
    read org_notifications(Path(org): Path<String>, Q(q): Q<InboxQ>) |tx, u| tasks::discussion::inbox(tx,u,&org,q.apps.as_deref() == Some("1"),q.news.as_deref() == Some("1"),q.away.as_deref() == Some("1"),q.keeping.as_deref() == Some("1"),q.shares.as_deref() == Some("1"));
    private_read open_assigned_plan_change(Path((org,id)): Path<(String,String)>) |tx, u| tasks::discussion::open_assigned_plan_change(tx, u, &org, &id);
    private_read open_assigned_plan_revision(Path((org,id)): Path<(String,String)>) |tx, u| tasks::discussion::open_assigned_plan_revision(tx, u, &org, &id);
    private_read open_assigned_plan_outcome(Path((org,id)): Path<(String,String)>) |tx, u| tasks::discussion::open_assigned_plan_outcome(tx, u, &org, &id);
    private_read open_assigned_plan_successor(Path((org,id)): Path<(String,String)>) |tx, u| tasks::discussion::open_assigned_plan_successor(tx,u,&org,&id,false);
    private_read open_assigned_plan_successor_outcome(Path((org,id)): Path<(String,String)>) |tx, u| tasks::discussion::open_assigned_plan_successor(tx,u,&org,&id,true);
    write read_notification(Path((org,id)): Path<(String,String)>) |tx, u| tasks::discussion::mark_read(tx,u,&org,&id);
}

// ---------------------------------------------------------------- app configuration and board templates

#[derive(Deserialize, Default)]
struct ConfigQ {
    workspace: Option<String>,
    project: Option<String>,
}

tx_handlers! {
    read list_org_apps(Path(org): Path<String>) |tx, u| appconfig::list_apps(tx, u, &org);
    read get_app_config(Path((org, app)): Path<(String, String)>, Q(q): Q<ConfigQ>) |tx, u| appconfig::get_config( tx, u, &org, &app, q.workspace.as_deref(), q.project.as_deref() );
    read get_ws_app_config(Path((ws, app)): Path<(String, String)>) |tx, u| { let w = orgs::find_ws(tx, &ws)?; appconfig::get_config(tx, u, &w.org_id, &app, Some(&w.id), None) };
    read get_project_app_config(Path((p, app)): Path<(String, String)>) |tx, u| { let p = orgs::find_project(tx, &p)?; appconfig::get_config(tx, u, &p.org_id, &app, Some(&p.workspace_id), Some(&p.id)) };
    write put_org_app_config(Path((org, app)): Path<(String, String)>, JsonIn(b): JsonIn<appconfig::PutIn>) |tx, u| appconfig::put_config( tx, u, &app, Level::Org, &org, b );
    write put_ws_app_config(Path((ws, app)): Path<(String, String)>, JsonIn(b): JsonIn<appconfig::PutIn>) |tx, u| appconfig::put_config( tx, u, &app, Level::Workspace, &ws, b );
    write put_project_app_config(Path((p, app)): Path<(String, String)>, JsonIn(b): JsonIn<appconfig::PutIn>) |tx, u| appconfig::put_config( tx, u, &app, Level::Project, &p, b );
    read list_board_templates(Path(org): Path<String>) |tx, u| boardtpl::list_templates(tx, u, &org);
    write save_board_template(Path(org): Path<String>, JsonIn(b): JsonIn<boardtpl::SaveIn>) |tx, u| boardtpl::save_template(tx, u, &org, b);
    write delete_board_template(Path((org, id)): Path<(String, String)>) |tx, u| boardtpl::delete_template(tx, u, &org, &id);
    write apply_board_template(Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<boardtpl::ApplyIn>) |tx, u| boardtpl::apply_template(tx, u, &org, &id, b);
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
            last_event_id.or(q.since),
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
        if collab::is_creative_room(&p) {
            answer["features"] = json!([collab::UNSIGNED_FEATURE]);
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

async fn collab_past_read(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    Q(q): Q<collab::collab_past::PastQuery>,
) -> ApiResult {
    read!(s, c, |tx, u| collab::collab_past::read(tx, u, &p, q))
}

async fn collab_past_forget(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(p): Path<collab::RoomPath>,
    Q(q): Q<collab::collab_past::PastQuery>,
) -> ApiResult {
    let user = c.user;
    let answer = s.store.write_after_commit(
        move |tx| collab::collab_past::forget(tx, &user, &p, q),
        |hub, (answer, event)| {
            if let Some(event) = event { hub.publish_collab_ops(event); }
            answer
        },
    ).await?;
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

use crate::service::{message_changes, message_marks, message_pins, message_questions, message_search, messages};

tx_handlers! {
    read list_conversations(Path(org): Path<String>, Q(q): Q<messages::ListQ>) |tx, u| messages::list(tx, u, &org, q);
    read asked_questions(Path(org): Path<String>) |tx, u| message_questions::asked(tx, u, &org);
    read search_messages(Path(org): Path<String>, Q(q): Q<message_search::MessageSearchQ>) |tx, u| message_search::search(tx, u, &org, q);
}
async fn create_conversation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<messages::ConversationIn>,
) -> ApiResult {
    let fed = s.federation().ctx();
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| messages::start(tx, &user, &org, b, &fed),
            move |hub, (answer, news)| {
                if let Some(news) = news {
                    hub.publish_conversation_members(news);
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}

tx_handlers! {
    read get_conversation(Path((org, id)): Path<(String, String)>) |tx, u| messages::get(tx, u, &org, &id);
    read conversation_reactions(Path((org, id)): Path<(String, String)>, Q(q): Q<message_marks::MarksQ>) |tx, u| message_marks::list(tx, u, &org, &id, q);
    read conversation_pins(Path((org, id)): Path<(String, String)>) |tx, u| message_pins::list(tx, u, &org, &id);
    read conversation_message(Path((org, id, message)): Path<(String, String, String)>) |tx, u| messages::one(tx, u, &org, &id, &message);
    read conversation_messages(Path((org, id)): Path<(String, String)>, Q(q): Q<messages::HistoryQ>) |tx, u| messages::history(tx, u, &org, &id, q);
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

async fn react_to_message(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id, message)): Path<(String, String, String)>,
    JsonIn(b): JsonIn<message_marks::MarkIn>,
) -> ApiResult {
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| message_marks::set(tx, &user, &org, &id, &message, b),
            move |hub, (answer, event)| {
                if let Some(event) = event {
                    hub.publish_message_reacted(event);
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}

async fn pin_message(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id, message)): Path<(String, String, String)>,
    JsonIn(b): JsonIn<message_pins::PinIn>,
) -> ApiResult {
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| message_pins::set(tx, &user, &org, &id, &message, b),
            move |hub, (answer, event)| {
                if let Some(event) = event {
                    hub.publish_message_pinned(event);
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}

async fn correct_message(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id, message)): Path<(String, String, String)>,
    JsonIn(b): JsonIn<message_changes::CorrectIn>,
) -> ApiResult {
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| message_changes::correct(tx, &user, &org, &id, &message, b),
            move |hub, (answer, event)| {
                if let Some(event) = event {
                    hub.publish_message_changed(event);
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}

async fn take_back_message(State(s): State<PortalState>, Auth(c): Auth, Path((org, id, message)): Path<(String, String, String)>) -> ApiResult {
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| message_changes::take_back(tx, &user, &org, &id, &message),
            move |hub, (answer, event)| {
                if let Some(event) = event {
                    hub.publish_message_changed(event);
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

async fn rename_conversation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<messages::RenameIn>,
) -> ApiResult {
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| messages::rename(tx, &user, &org, &id, b),
            move |hub, (answer, event)| {
                if let Some(event) = event {
                    hub.publish_conversation_renamed(event);
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
}

async fn conversation_members_change(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
    JsonIn(b): JsonIn<messages::MembersIn>,
) -> ApiResult {
    let fed = s.federation().ctx();
    let user = c.user;
    let answer = s
        .store
        .write_after_commit(
            move |tx| messages::members(tx, &user, &org, &id, b, &fed),
            move |hub, (answer, news)| {
                if let Some(news) = news {
                    hub.publish_conversation_members(news);
                }
                answer
            },
        )
        .await?;
    Ok(Json(answer))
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

tx_handlers! {
    read list_playbook_publications(Path(pid): Path<String>, Q(query): Q<service::playbooks::PlaybookListQuery>) |tx, u| service::playbooks::list_project(tx, u, &pid, &query);
}
async fn list_my_retired_playbooks(
    State(s): State<PortalState>, Auth(c): Auth, Path(pid): Path<String>, Q(query): Q<service::playbooks::PlaybookListQuery>,
) -> ApiResult<Response> {
    let page = s.store.read(move |tx| service::playbooks::list_retired_by_me(tx, &c.user, &pid, &query)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(page)).into_response())
}

tx_handlers! {
    private_read list_playbook_shared_actions(Path(pid): Path<String>, Q(query): Q<service::shared_action_fixture::DirectoryQuery>) |tx, u| service::playbooks::shared_action_options(tx, u, &pid, query);
    private_read preview_playbook_shared_action(Path((pid, owner, revision)): Path<(String, String, i64)>) |tx, u| service::playbooks::shared_action_preview(tx, u, &pid, &owner, revision);
    write publish_playbook_revision(Path(pid): Path<String>, JsonIn(b): JsonIn<service::playbooks::Publication>) |tx, u| service::playbooks::publish(tx, u, &pid, b);
}
async fn get_playbook_revision(State(s): State<PortalState>, Auth(c): Auth,
    Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::playbooks::read_revision(tx, &c.user, &pid, &publisher, &id, revision)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

tx_handlers! {
    private_read preview_playbook_fixture(Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>, JsonIn(input): JsonIn<service::playbooks::fixture_rehearsal::Plan>) |tx, u| { use service::playbooks::fixture_rehearsal as fixture; fixture::preview(tx, u, fixture::ExactPlaybook { project: &pid, publisher: &publisher, id: &id, revision }, input) };
    private_write run_playbook_fixture(Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>, JsonIn(input): JsonIn<service::playbooks::fixture_rehearsal::Confirm>) |tx, u| { use service::playbooks::fixture_rehearsal as fixture; fixture::run(tx, u, fixture::ExactPlaybook { project: &pid, publisher: &publisher, id: &id, revision }, input) };
    private_read read_playbook_fixture_receipt(Path((pid, publisher, id, revision, request)): Path<(String, String, String, i64, String)>, Q(query): Q<service::playbooks::fixture_rehearsal::ReceiptQuery>) |tx, u| { use service::playbooks::fixture_rehearsal as fixture; fixture::receipt(tx, u, fixture::ExactPlaybook { project: &pid, publisher: &publisher, id: &id, revision }, &request, query) };
    write retire_playbook_revision(Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>) |tx, u| service::playbooks::retire(tx, u, &pid, &publisher, &id, revision, None);
    write retire_playbook_with_successor(Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>, JsonIn(b): JsonIn<service::playbooks::ReviewedSuccessor>) |tx, u| service::playbooks::retire(tx, u, &pid, &publisher, &id, revision, Some(b));
    read preview_playbook_successor(Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>, JsonIn(b): JsonIn<service::playbooks::ReviewedSuccessor>) |tx, u| service::playbooks::preview_successor(tx, u, &pid, &publisher, &id, revision, b);
    write withdraw_playbook_successor(Path((pid, publisher, id, revision)): Path<(String, String, String, i64)>, JsonIn(b): JsonIn<service::playbooks::ReviewedSuccessor>) |tx, u| service::playbooks::withdraw_successor(tx, u, &pid, &publisher, &id, revision, b);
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
tx_handlers! {
    private_write share_agent_progress(Path(pid): Path<String>, JsonIn(input): JsonIn<service::agent_progress::ShareIn>) |tx, u| service::agent_progress::share(tx, u, &pid, input);
    private_read read_agent_progress(Path((pid, id)): Path<(String, String)>) |tx, u| service::agent_progress::read(tx, u, &pid, &id);
    private_read agent_progress_receipt(Path((pid, key)): Path<(String, String)>) |tx, u| service::agent_progress::receipt(tx, u, &pid, &key);
    private_read agent_progress_terminal_receipt(Path((pid, key)): Path<(String, String)>) |tx, u| service::agent_progress::terminal_receipt(tx, u, &pid, &key);
    private_read read_agent_progress_revocation(Path((pid, id)): Path<(String, String)>) |tx, u| service::agent_progress::revocation(tx, u, &pid, &id);
    private_write revoke_agent_progress(Path((pid, id)): Path<(String, String)>) |tx, u| service::agent_progress::revoke(tx, u, &pid, &id);
}

tx_handlers! {
    write create_packet_correction(Path((pid, packet)): Path<(String, String)>, JsonIn(input): JsonIn<service::research_packets::corrections::CreateIn>) |tx, u| service::research_packets::corrections::create(tx, u, &pid, &packet, input);
    private_read list_packet_corrections(Path((pid, packet)): Path<(String, String)>, Q(query): Q<service::research_packets::corrections::ListQuery>) |tx, u| service::research_packets::corrections::list(tx, u, &pid, &packet, query);
    private_read read_packet_correction_receipt(Path((pid, packet, request)): Path<(String, String, String)>) |tx, u| service::research_packets::corrections::receipt(tx, u, &pid, &packet, &request);
    private_read read_packet_correction_response(Path((pid, packet, id)): Path<(String, String, String)>, Q(query): Q<service::research_packets::corrections::ListQuery>) |tx, u| service::research_packets::corrections::response(tx, u, &pid, &packet, &id, query);
    write respond_to_packet_correction(Path((pid, packet, id)): Path<(String, String, String)>, JsonIn(input): JsonIn<service::research_packets::corrections::RespondIn>) |tx, u| service::research_packets::corrections::respond(tx, u, &pid, &packet, &id, input);
    private_read read_packet_correction_follow_up(Path((pid, packet, id)): Path<(String, String, String)>, Q(query): Q<service::research_packets::corrections::ListQuery>) |tx, u| service::research_packets::corrections::follow_up(tx, u, &pid, &packet, &id, query);
    private_write record_packet_correction_follow_up(Path((pid, packet, id)): Path<(String, String, String)>, JsonIn(input): JsonIn<service::research_packets::corrections::FollowUpIn>) |tx, u| service::research_packets::corrections::record_follow_up(tx, u, &pid, &packet, &id, input);
    private_read read_packet_correction_follow_up_attempt(Path((pid, packet, id, attempt)): Path<(String, String, String, String)>, Q(query): Q<service::research_packets::corrections::FollowUpIn>) |tx, u| service::research_packets::corrections::follow_up_attempt(tx, u, &service::research_packets::corrections::FollowUpAttemptRef { project: &pid, packet: &packet, id: &id, attempt: &attempt }, query, false);
    private_write close_packet_correction_follow_up_attempt(Path((pid, packet, id, attempt)): Path<(String, String, String, String)>, JsonIn(input): JsonIn<service::research_packets::corrections::FollowUpIn>) |tx, u| service::research_packets::corrections::follow_up_attempt(tx, u, &service::research_packets::corrections::FollowUpAttemptRef { project: &pid, packet: &packet, id: &id, attempt: &attempt }, input, true);
    write reserve_research_packet(Path((pid, packet)): Path<(String, String)>, JsonIn(input): JsonIn<service::research_packets::PrepareIn>) |tx, u| service::research_packets::reserve(tx, u, &pid, &packet, input);
}
async fn read_packet_preparation(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, key)): Path<(String, String, String)>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::research_packets::read_preparation(tx, &c.user, &pid, &packet, &key)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

tx_handlers! {
    write publish_research_packet(Path((pid, packet)): Path<(String, String)>, JsonIn(input): JsonIn<service::research_packets::PublishIn>) |tx, u| service::research_packets::publish(tx, u, &pid, &packet, input);
}
async fn research_packet_history(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet)): Path<(String, String)>,
    Q(query): Q<service::research_packets::HistoryQuery>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::research_packets::history(tx, &c.user, &pid, &packet, query)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

tx_handlers! {
    write close_research_packet_submission(Path((pid, packet, submission)): Path<(String, String, String)>, JsonIn(input): JsonIn<service::research_packets::ReserveIn>) |tx, u| service::research_packets::close(tx, u, &pid, &packet, &submission, input);
}
async fn research_packet_submission(
    State(s): State<PortalState>, Auth(c): Auth, Path((pid, packet, submission)): Path<(String, String, String)>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::research_packets::lookup_submission(tx, &c.user, &pid, &packet, &submission)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

tx_handlers! {
    read snapshot_storage(Path(org): Path<String>) |tx, u| service::snapshots::storage_usage(tx, u, &org);
    read list_snapshots(Path(org): Path<String>, Q(q): Q<service::snapshots::ListQuery>) |tx, u| service::snapshots::list(tx, u, &org, &q);
}
async fn create_snapshot(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<service::snapshots::SnapshotIn>,
) -> ApiResult {
    let url = s.public_url();
    write!(s, c, |tx, u| service::snapshots::create(
        tx,
        u,
        &org,
        b,
        url.as_deref()
    ))
}

tx_handlers! {
    write share_answer(Path((project, attempt)): Path<(String, String)>, JsonIn(answer): JsonIn<service::snapshots::AnswerShareIn>) |tx, u| service::snapshots::share_answer(tx, u, &project, &attempt, answer);
    read read_answer_share(Path((project, attempt)): Path<(String, String)>) |tx, u| service::snapshots::read_answer_share(tx, u, &project, &attempt);
    write update_page(Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<service::snapshots::PageIn>) |tx, u| service::snapshots::update_page(tx, u, &org, &id, b);
    write revoke_snapshot(Path((org, id)): Path<(String, String)>) |tx, u| service::snapshots::revoke(tx, u, &org, &id);
    write pin_snapshot(Path((org, id)): Path<(String, String)>, JsonIn(b): JsonIn<service::snapshots::PinIn>) |tx, u| service::snapshots::pin(tx, u, &org, &id, b);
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

tx_handlers! {
    private_read list_shared_action_fixtures(Path(ws): Path<String>, Q(query): Q<service::shared_action_fixture::DirectoryQuery>) |tx, u| service::shared_action_fixture::directory(tx, u, &ws, query);
    private_read manage_shared_action_fixtures(Path(ws): Path<String>) |tx, u| service::shared_action_fixture::management(tx, u, &ws);
    write publish_shared_action_fixture(Path((ws, revision)): Path<(String, i64)>, JsonIn(body): JsonIn<service::shared_action_fixture::Publish>) |tx, u| service::shared_action_fixture::publish(tx, u, &ws, revision, body);
    write retire_shared_action_fixture(Path((ws, revision)): Path<(String, i64)>) |tx, u| service::shared_action_fixture::retire(tx, u, &ws, revision);
    private_read preview_shared_action_fixture(Path((ws, owner, revision)): Path<(String, String, i64)>) |tx, u| service::shared_action_fixture::preview(tx, u, &ws, &owner, revision);
}
async fn list_agent_services(
    State(s): State<PortalState>, Auth(c): Auth, Path(ws): Path<String>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::agent_services::list(tx, &c.user, &ws)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

tx_handlers! {
    write publish_agent_service(Path(ws): Path<String>, JsonIn(body): JsonIn<service::agent_services::ServiceSpec>) |tx, u| service::agent_services::publish(tx, u, &ws, body);
    write revise_agent_service(Path((ws, id)): Path<(String, String)>, JsonIn(body): JsonIn<service::agent_services::Revise>) |tx, u| service::agent_services::revise(tx, u, &ws, &id, body);
    write retire_agent_service(Path((ws, id)): Path<(String, String)>, JsonIn(body): JsonIn<service::agent_services::Retire>) |tx, u| service::agent_services::retire(tx, u, &ws, &id, body);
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

tx_handlers! {
    write offer_service_transfer(Path((ws, id)): Path<(String, String)>, JsonIn(body): JsonIn<service::agent_services::stewardship::Offer>) |tx, u| service::agent_services::stewardship::offer(tx, u, &ws, &id, body);
    write settle_service_transfer(Path((ws, id, offer, action)): Path<(String, String, String, String)>) |tx, u| service::agent_services::stewardship::settle(tx, u, &ws, &id, &offer, &action);
}
async fn open_agent_service(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, revision)): Path<(String, String, i64)>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::agent_services::open(tx, &c.user, &ws, &id, revision)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

tx_handlers! {
    private_read service_rehearsal_reviewers(Path((ws, id, revision)): Path<(String, String, i64)>, Q(query): Q<service::agent_services::rehearsals::ReviewerQuery>) |tx, u| service::agent_services::rehearsals::reviewers(tx, u, &ws, &id, revision, query);
}
async fn preview_service_rehearsal(
    State(s): State<PortalState>, Auth(c): Auth, Path((ws, id, revision)): Path<(String, String, i64)>,
    JsonIn(body): JsonIn<service::agent_services::rehearsals::PreviewIn>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::agent_services::rehearsals::preview(tx, &c.user, &ws, &id, revision, body)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

tx_handlers! {
    write publish_service_rehearsal(Path((ws, id, revision)): Path<(String, String, i64)>, JsonIn(body): JsonIn<service::agent_services::rehearsals::PublishIn>) |tx, u| service::agent_services::rehearsals::publish(tx, u, &ws, &id, revision, body);
}

fn private_json_response(result: Result<Value, MiniError>) -> Response {
    let mut response = match result { Ok(data) => Json(data).into_response(), Err(err) => ApiError(err).into_response() };
    response.headers_mut().insert(axum::http::header::CACHE_CONTROL, axum::http::HeaderValue::from_static("no-store"));
    response
}

tx_handlers! {
    private_read service_rehearsal_receipt(Path((ws, id, request)): Path<(String, String, String)>) |tx, u| service::agent_services::rehearsals::receipt(tx, u, &ws, &id, &request);
    private_read read_service_rehearsal(Path(id): Path<String>) |tx, u| service::agent_services::rehearsals::read(tx, u, &id);
    private_read service_rehearsal_pilot_readiness(Path(id): Path<String>) |tx, u| service::agent_services::rehearsals::pilot_readiness(tx, u, &id);
    private_read service_rehearsal_pilot_plan_preview(Path(id): Path<String>) |tx, u| service::agent_services::rehearsals::pilot_plan_preview(tx, u, &id);
    private_read read_service_pilot_plan(Path(id): Path<String>) |tx, u| service::agent_services::rehearsals::pilot_review::read(tx, u, &id);
    write share_service_pilot_plan(Path(id): Path<String>, JsonIn(body): JsonIn<service::agent_services::rehearsals::pilot_review::ShareIn>) |tx, u| service::agent_services::rehearsals::pilot_review::share(tx, u, &id, body);
    write decide_service_pilot_plan(Path(id): Path<String>, JsonIn(body): JsonIn<service::agent_services::rehearsals::pilot_review::DecideIn>) |tx, u| service::agent_services::rehearsals::pilot_review::decide(tx, u, &id, body);
    private_read list_service_rehearsals(Path(ws): Path<String>, Q(query): Q<service::agent_services::rehearsals::ListQuery>) |tx, u| service::agent_services::rehearsals::list(tx, u, &ws, query);
    private_write decide_service_rehearsal(Path(id): Path<String>, JsonIn(body): JsonIn<service::agent_services::rehearsals::DecisionIn>) |tx, u| service::agent_services::rehearsals::decide(tx, u, &id, body);
    write request_agent_service(Path((ws, id, revision)): Path<(String, String, i64)>, JsonIn(body): JsonIn<service::agent_services::ServiceRequest>) |tx, u| service::agent_services::request(tx, u, &ws, &id, revision, body);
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

tx_handlers! {
    read list_work_orders(Path(ws): Path<String>) |tx, u| service::work_orders::list(tx, u, &ws);
    write create_work_order(Path(ws): Path<String>, JsonIn(b): JsonIn<service::work_orders::WorkOrderIn>) |tx, u| service::work_orders::create(tx, u, &ws, b);
    read get_work_order(Path(id): Path<String>) |tx, u| service::work_orders::get(tx, u, &id);
    private_read work_order_fixture_pool_choices(Path(order): Path<String>) |tx, u| service::p107_fixture_dispatch::choices(tx, u, &order);
    private_read preview_work_order_fixture_dispatch(Path(order): Path<String>, JsonIn(input): JsonIn<service::p107_fixture_dispatch::Draft>) |tx, u| service::p107_fixture_dispatch::preview(tx, u, &order, input);
    private_write confirm_work_order_fixture_dispatch(Path(order): Path<String>, JsonIn(input): JsonIn<service::p107_fixture_dispatch::Confirm>) |tx, u| service::p107_fixture_dispatch::confirm(tx, u, &order, input, mini_contract::now_ms());
    private_read work_order_fixture_dispatch_receipt(Path((order, request)): Path<(String, String)>) |tx, u| service::p107_fixture_dispatch::receipt(tx, u, &order, &request);
    private_read preview_work_order_fixture_control(Path((order, action)): Path<(String, String)>) |tx, u| service::p107_fixture_dispatch::preview_control(tx, u, &order, &action);
    private_write confirm_work_order_fixture_control(Path((order, action)): Path<(String, String)>, JsonIn(input): JsonIn<service::p107_fixture_dispatch::ConfirmControl>) |tx, u| service::p107_fixture_dispatch::confirm_control(tx, u, &order, &action, input, mini_contract::now_ms());
    private_read work_order_fixture_control_receipt(Path((order, request)): Path<(String, String)>) |tx, u| service::p107_fixture_dispatch::control_receipt(tx, u, &order, &request);
    private_read preview_work_order_fixture_renewal(Path(order): Path<String>) |tx, u| service::p107_fixture_dispatch::preview_renewal(tx, u, &order);
    private_read work_order_fixture_replacement_goal_choice(Path(order): Path<String>) |tx, u| service::p107_fixture_dispatch::replacement_goal_choice(tx, u, &order);
    private_read preview_work_order_fixture_replacement_goal(Path(order): Path<String>, JsonIn(input): JsonIn<service::p107_fixture_dispatch::ReplacementGoalPreview>) |tx, u| service::p107_fixture_dispatch::preview_replacement_goal(tx, u, &order, input);
    private_write confirm_work_order_fixture_replacement_goal(Path(order): Path<String>, JsonIn(input): JsonIn<service::p107_fixture_dispatch::ConfirmReplacementGoal>) |tx, u| service::p107_fixture_dispatch::confirm_replacement_goal(tx, u, &order, input, mini_contract::now_ms());
    private_write confirm_work_order_fixture_renewal(Path(order): Path<String>, JsonIn(input): JsonIn<service::p107_fixture_dispatch::ConfirmControl>) |tx, u| service::p107_fixture_dispatch::confirm_renewal(tx, u, &order, input, mini_contract::now_ms());
    private_read work_order_fixture_renewal_receipt(Path((order, request)): Path<(String, String)>) |tx, u| service::p107_fixture_dispatch::renewal_receipt(tx, u, &order, &request);
    private_read read_work_order_fixture_result(Path(order): Path<String>) |tx, u| service::p107_fixture_dispatch::result::shared(tx, u, &order);
    private_read preview_work_order_fixture_result(Path(order): Path<String>) |tx, u| service::p107_fixture_dispatch::result::preview(tx, u, &order);
    private_write publish_work_order_fixture_result(Path(order): Path<String>, JsonIn(input): JsonIn<service::p107_fixture_dispatch::ConfirmControl>) |tx, u| service::p107_fixture_dispatch::result::publish(tx, u, &order, input, mini_contract::now_ms());
    private_read work_order_fixture_result_receipt(Path((order, request)): Path<(String, String)>) |tx, u| service::p107_fixture_dispatch::result::receipt(tx, u, &order, &request);
    private_read get_work_order_timeline(Path(id): Path<String>) |tx, u| service::work_orders::timeline::get(tx, u, &id);
    private_read work_order_assignment_nominees(Path(id): Path<String>, Q(query): Q<service::work_orders::AssignmentNomineesQuery>) |tx, u| service::work_orders::assignment_nominees(tx, u, &id, query);
    private_read work_order_assignment_preflight(Path(id): Path<String>, Q(query): Q<service::work_orders::AssignmentPreflightQuery>) |tx, u| service::work_orders::assignment_preflight(tx, u, &id, query);
    private_write confirm_work_order_assignment_offer(Path(id): Path<String>, JsonIn(input): JsonIn<service::work_orders::assignment::Confirm>) |tx, u| service::work_orders::assignment::confirm(tx, u, &id, input);
    private_read read_work_order_assignment_offer(Path((order, offer)): Path<(String, String)>) |tx, u| service::work_orders::assignment::read(tx, u, &order, &offer);
    private_write accept_work_order_assignment_offer(Path((order, offer)): Path<(String, String)>, JsonIn(input): JsonIn<service::work_orders::assignment::Accept>) |tx, u| service::work_orders::assignment::accept(tx, u, &order, &offer, input);
    private_write dismiss_work_order_assignment_offer(Path((order, offer)): Path<(String, String)>, JsonIn(input): JsonIn<service::work_orders::assignment::Dismiss>) |tx, u| service::work_orders::assignment::dismiss(tx, u, &order, &offer, input);
    private_read read_work_order_assignment_offer_receipt(Path((order, request)): Path<(String, String)>) |tx, u| service::work_orders::assignment::receipt(tx, u, &order, &request);
    write step_work_order(Path((id, step)): Path<(String, String)>, JsonIn(b): JsonIn<service::work_orders::StepIn>) |tx, u| service::work_orders::step(tx, u, &id, &step, b);
}

// ---------------------------------------------------------------- boundary releases (two-team approval)

tx_handlers! {
    read list_boundary_releases(Path(id): Path<String>) |tx, u| service::boundary_release::list(tx, u, &id);
    write propose_boundary_release(Path(id): Path<String>, JsonIn(b): JsonIn<service::boundary_release::ProposeIn>) |tx, u| service::boundary_release::propose(tx, u, &id, b);
    read get_boundary_release(Path(id): Path<String>) |tx, u| service::boundary_release::get(tx, u, &id);
    write step_boundary_release(Path((id, step)): Path<(String, String)>, JsonIn(b): JsonIn<service::boundary_release::StepIn>) |tx, u| service::boundary_release::step(tx, u, &id, &step, b);
}

// ---------------------------------------------------------------- evidence grants (an excerpt lent to one run)

tx_handlers! {
    private_read evidence_grant_lifecycle(Path(id): Path<String>) |tx, u| service::evidence_grant::lifecycle(tx, u, &id);
    private_read list_evidence_grants(Path(id): Path<String>) |tx, u| service::evidence_grant::list(tx, u, &id);
    private_read preview_evidence_grant(Path(id): Path<String>, JsonIn(b): JsonIn<service::evidence_grant::GrantIn>) |tx, u| service::evidence_grant::preview(tx, u, &id, b);
    private_write create_evidence_grant(Path(id): Path<String>, JsonIn(b): JsonIn<service::evidence_grant::GrantIn>) |tx, u| service::evidence_grant::create(tx, u, &id, b);
    private_read get_evidence_grant(Path(id): Path<String>) |tx, u| service::evidence_grant::get(tx, u, &id);
    private_write read_evidence_grant(Path(id): Path<String>, JsonIn(b): JsonIn<service::evidence_grant::ReadIn>) |tx, u| service::evidence_grant::read(tx, u, &id, b);
    private_write revoke_evidence_grant(Path(id): Path<String>, JsonIn(b): JsonIn<service::evidence_grant::RevokeIn>) |tx, u| service::evidence_grant::revoke(tx, u, &id, b);
}

// ------------------------------------------------------------------- deliverables (contract, delivery, acceptance)

tx_handlers! {
    read compare_recommendations(Path(id): Path<String>, Q(input): Q<service::deliverable::ComparisonIn>) |tx, u| service::deliverable::compare(tx, u, &id, input);
    private_read check_recommendation_evidence(Path(id): Path<String>, Q(input): Q<service::deliverable::ComparisonIn>) |tx, u| service::deliverable::comparison_evidence(tx, u, &id, input);
}
async fn preview_recommendation_summary(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, Q(input): Q<service::deliverable::ComparisonIn>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::deliverable::comparison_summary_preview(tx, &c.user, &id, input)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

tx_handlers! {
    write publish_recommendation_summary(Path(id): Path<String>, JsonIn(input): JsonIn<service::deliverable::PublishProviderSummaryIn>) |tx, u| service::deliverable::publish_provider_summary(tx, u, &id, input);
}
async fn read_recommendation_summary(
    State(s): State<PortalState>, Auth(c): Auth, Path(id): Path<String>, Q(input): Q<service::deliverable::ProviderSummaryQuery>,
) -> ApiResult<Response> {
    let data = s.store.read(move |tx| service::deliverable::published_provider_summary(tx, &c.user, &id, input)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}

tx_handlers! {
    write decide_recommendations(Path(id): Path<String>, JsonIn(input): JsonIn<service::deliverable::ComparisonDecisionIn>) |tx, u| service::deliverable::decide_comparison(tx, u, &id, input);
    read list_verification_checkpoints(Path(id): Path<String>) |tx, u| service::deliverable::verification_checkpoints(tx, u, &id);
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

tx_handlers! {
    write propose_verification_checkpoint(Path(id): Path<String>, JsonIn(b): JsonIn<service::deliverable::VerificationProposalIn>) |tx, u| service::deliverable::propose_verification(tx, u, &id, b);
    write approve_verification_checkpoint(Path((id, checkpoint)): Path<(String, String)>, JsonIn(b): JsonIn<service::deliverable::VerificationApprovalIn>) |tx, u| service::deliverable::approve_verification(tx, u, &id, &checkpoint, b);
    private_read delivery_evidence_options(Path(id): Path<String>, Q(query): Q<service::deliverable::ReferenceOptionsQuery>) |tx, u| service::deliverable::evidence_reference_options(tx, u, &id, query);
    private_read deliverable_submission_context(Path(id): Path<String>) |tx, u| service::deliverable::submission_context(tx, u, &id);
    private_read preview_deliverable_submission(Path(id): Path<String>, JsonIn(body): JsonIn<service::deliverable::DeliveryDraft>) |tx, u| service::deliverable::preview_submission(tx, u, &id, body);
    private_write submit_reviewed_delivery(Path(id): Path<String>, JsonIn(body): JsonIn<service::deliverable::ReviewedDeliveryIn>) |tx, u| service::deliverable::submit_reviewed(tx, u, &id, body);
    private_read deliverable_submission_receipt(Path((id,binding)): Path<(String,String)>) |tx, u| service::deliverable::submission_receipt(tx, u, &id, &binding);
    private_write review_deliverable_revision(Path((id, revision)): Path<(String, u32)>, JsonIn(body): JsonIn<service::deliverable::RevisionDecisionIn>) |tx, u| service::deliverable::review_revision(tx, u, &id, revision, body);
    private_read get_deliverable_revision(Path((id, revision)): Path<(String, u32)>) |tx, u| service::deliverable::get_revision(tx, u, &id, revision);
    read get_deliverable(Path(id): Path<String>) |tx, u| service::deliverable::get(tx, u, &id);
    write step_deliverable(Path((id, step)): Path<(String, String)>, JsonIn(b): JsonIn<service::deliverable::StepIn>) |tx, u| service::deliverable::step(tx, u, &id, &step, b);
}

mod announcements;
mod knowledge;
mod message_later;
mod message_polls;
mod thanks;
mod p32_document_review;
mod p34_check_digests;
mod webhook_inbox;
mod workspace_access;
mod profiles;
mod project_access_request;
mod project_shares;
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

tx_handlers! {
    read list_handoffs(Path(org): Path<String>) |tx, u| service::handoffs::list(tx, u, &org);
}
async fn offer_handoff(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(b): JsonIn<service::handoffs::OfferIn>,
) -> ApiResult {
    handoff_write!(s, c, |tx, u| service::handoffs::offer(tx, u, &org, b))
}

tx_handlers! {
    read get_handoff(Path((org, id)): Path<(String, String)>) |tx, u| service::handoffs::get(tx, u, &org, &id);
}
async fn handoff_continuation(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, id)): Path<(String, String)>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::handoffs::continuation(tx, &c.user, &org, &id)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

tx_handlers! {
    write prepare_handoff_continuation(Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::handoffs::PrepareContinuationIn>) |tx, u| service::handoffs::prepare_continuation(tx, u, &org, &id, input);
    write cancel_handoff_continuation(Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::handoffs::CancelContinuationIn>) |tx, u| service::handoffs::cancel_continuation(tx, u, &org, &id, input);
    write close_handoff_continuation(Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::handoffs::CancelContinuationIn>) |tx, u| service::handoffs::close_continuation(tx, u, &org, &id, input);
}
async fn read_closed_handoff_continuation(
    State(s): State<PortalState>, Auth(c): Auth, Path((org, id, successor)): Path<(String, String, String)>,
) -> ApiResult<Response> {
    let item = s.store.read(move |tx| service::handoffs::read_closed_continuation(tx, &c.user, &org, &id, &successor)).await?;
    Ok(([(axum::http::header::CACHE_CONTROL, "no-store")], Json(item)).into_response())
}

tx_handlers! {
    write start_handoff_continuation(Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::handoffs::StartContinuationIn>) |tx, u| service::handoffs::start_continuation(tx, u, &org, &id, input);
    write finish_handoff_continuation(Path((org, id)): Path<(String, String)>, JsonIn(input): JsonIn<service::handoffs::FinishContinuationIn>) |tx, u| service::handoffs::finish_continuation(tx, u, &org, &id, input);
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
mod app_keeping;
mod builder_starters;
mod p39_external_review;
mod time_away;
