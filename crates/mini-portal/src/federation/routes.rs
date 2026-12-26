//! Federation's HTTP routes (docs/PORTAL_API.md § Federation).
//!
//! Between portals, at the server root: `GET /.well-known/mini-portal` and `POST /fed/v1/inbox`. For people, under
//! `/portal/v1`: an org's policy (`GET`/`PUT /orgs/{org}/federation`) and where a person receives outside mail
//! (`GET`/`PUT /me/federation`).

use super::policy;
use super::sign::{self, Refusal};
use super::wire::{with_host, Delivery, Receipt};
use super::{coded, inbox, Cache, PolicyRow, INBOX, WELL_KNOWN};
use crate::http::{ApiError, Auth, JsonIn, PortalState, SeenVersion, Q};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::ratelimit::Class;
use crate::service::{audit, find_org};
use crate::store::Tx;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, Request, State};
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

/// A delivery's body: a 16 KB message with its envelope, with room to spare.
pub const MAX_INBOX_BYTES: usize = 256 * 1024;

pub fn peer() -> Router<PortalState> {
    Router::new().route(WELL_KNOWN, get(well_known)).route(INBOX, post(inbox_post).layer(DefaultBodyLimit::max(MAX_INBOX_BYTES)))
}

pub fn api() -> Router<PortalState> {
    Router::new().route("/orgs/{org}/federation", get(get_org).put(put_org)).route("/me/federation", get(get_me).put(put_me))
}

fn off() -> ApiError {
    ApiError(MiniError::not_found("This portal does not exchange mail with other portals."))
}

async fn well_known(State(s): State<PortalState>) -> Result<Json<Value>, ApiError> {
    let fed = s.federation();
    if !fed.config().enabled {
        return Err(off());
    }
    fed.well_known().map(Json).ok_or_else(off)
}

fn refused(r: Refusal) -> ApiError {
    ApiError(coded(MiniError::new(ErrorCode::Unauthenticated, "The request's signature was not accepted."), r.code(), json!({})))
}

fn header<'a>(h: &'a HeaderMap, name: &str) -> &'a str {
    h.get(name).and_then(|v| v.to_str().ok()).unwrap_or_default()
}

async fn inbox_post(State(s): State<PortalState>, req: Request) -> Response {
    match inbox_inner(&s, req).await {
        Ok(v) => Json(v).into_response(),
        Err(e) => e,
    }
}

/// A signed request from another portal whose signature checked out against that portal's published keys.
pub(super) struct Verified {
    /// The signer: the portal the request speaks for.
    pub host: Host,
    pub body: Bytes,
    pub nonce: String,
    pub now: i64,
}

/// Checks a signed `POST` to `target` (one of this portal's federation URLs): limited by caller before anything else, the
/// body bounded by `max`, the signature fresh and made by a key the signer publishes. The nonce is the caller's to record,
/// in the same transaction as whatever the request stores.
#[allow(clippy::result_large_err)]
pub(super) async fn verified(s: &PortalState, req: Request, target: &str, max: usize) -> Result<Verified, Response> {
    let api = |e: ApiError| e.into_response();
    let fed = s.federation();
    // Before the signature is known good its portal is only a claim: limit by who is calling.
    let limiter = &s.inner.limiter;
    let limits = limiter.limits();
    let caller = crate::http::client_key(&req, limits.trust_proxy);
    if limits.enabled {
        if let Err(l) = limiter.check(Class::FedInbox, &caller) {
            return Err(l.into_response());
        }
    }
    let headers = req.headers().clone();
    let body: Bytes = axum::body::to_bytes(req.into_body(), max).await.map_err(|_| api(ApiError(MiniError::invalid("The body is too large or cut short."))))?;
    let claim = sign::parse(header(&headers, "signature-input"), header(&headers, "signature"), header(&headers, "content-digest"), &body).map_err(|r| api(refused(r)))?;
    let now = now_ms();
    if !claim.fresh(now / 1000) {
        return Err(api(refused(Refusal::Skew)));
    }
    let host = claim.host.clone();
    if fed.identity().is_some_and(|me| me.host == host) {
        return Err(api(refused(Refusal::UnknownKey)));
    }
    let keys = match fed.cached_peer(&host, Some(&claim.key_id)) {
        Cache::Keys(_, keys) => keys,
        Cache::Failed(_) => return Err(api(refused(Refusal::UnknownKey))),
        Cache::Miss => fetch_keys(s, &host, limits.enabled.then_some(caller.as_str()), false).await?,
        // Due to be asked again (a revoked key goes within the hour); until an answer comes, what it said last.
        Cache::Stale(_, keys) => fetch_keys(s, &host, limits.enabled.then_some(caller.as_str()), true).await.unwrap_or(keys),
    };
    let created_ms = claim.created_ms().ok_or_else(|| api(refused(Refusal::Skew)))?;
    let key = keys.iter().find(|k| k.id == claim.key_id && k.covers(created_ms)).ok_or_else(|| api(refused(Refusal::UnknownKey)))?;
    if !claim.verify(&key.key, "POST", target) {
        return Err(api(refused(Refusal::BadSignature)));
    }
    Ok(Verified { host, body, nonce: claim.nonce, now })
}

#[allow(clippy::result_large_err)]
async fn inbox_inner(s: &PortalState, req: Request) -> Result<Receipt, Response> {
    let api = |e: ApiError| e.into_response();
    let fed = s.federation();
    let (Some(target), true) = (fed.inbox_url(), fed.config().enabled) else {
        return Err(api(off()));
    };
    let Verified { host, body, nonce, now } = verified(s, req, &target, MAX_INBOX_BYTES).await?;
    let limiter = &s.inner.limiter;
    let limits = limiter.limits();
    let wire: Delivery =
        serde_json::from_slice(&body).map_err(|e| api(ApiError(coded(MiniError::invalid(format!("Not a delivery: {e}")), "bad_delivery", json!({})))))?;
    let d = wire.localize(fed.identity().map(|i| i.host).as_ref());
    let sender = inbox::Sender::Remote(host.clone());
    // Only a sender the signer speaks for is counted against anything.
    inbox::aligned(&d, &sender).map_err(|e| api(e.into()))?;
    // Limited before anything is stored, the nonce included: the sender's retry of a limited delivery is not a replay. The
    // portal's own limits first, so one over them never spends the budget all portals share.
    if limits.enabled {
        limiter.check(Class::FedPortal, &super::domain_of(&host)).map_err(IntoResponse::into_response)?;
        limiter.check(Class::FedSender, &d.message.from.to_string()).map_err(IntoResponse::into_response)?;
        limiter.check(Class::FedGlobal, "inbound").map_err(IntoResponse::into_response)?;
    }
    let (state, h) = (s.clone(), host.to_string());
    // The nonce and the delivery are stored together: one refused for its org's or recipient's limits leaves no nonce.
    let got = s
        .store
        .write_after_commit(
            move |tx| {
                if tx.fed_nonce_seen(&h, &nonce, now)? {
                    return Ok(None);
                }
                inbox::receive(tx, &d, &sender, &inbox::Budget::of(&state.inner.limiter), now).map(Some)
            },
            |hub, got| got.map(|mut out| {
                for draft in out.drafts.drain(..) {
                    hub.publish_message_created(draft);
                }
                out
            }),
        )
        .await
        .map_err(|e| api(e.into()))?;
    let Some(got) = got else {
        return Err(api(refused(Refusal::Replay)));
    };
    // The sender names these with this portal's host, as it addressed them.
    let me = fed.identity().map(|i| i.host).ok_or_else(|| api(off()))?;
    let accepted = got.accepted.into_iter().map(|a| with_host(a, &me)).collect();
    let refused = got.refused.into_iter().map(|r| inbox::RefusedTo { to: with_host(r.to, &me), ..r }).collect();
    Ok(Receipt { accepted, refused })
}

/// Fetches `host`'s keys for a request nobody has verified yet, so only within bounds: for a portal some enabled org here
/// could admit, and holding a slot for the fetch alone. A first lookup takes one of [`super::KEY_LOOKUPS`], at most
/// [`crate::ratelimit::RateLimits::fed_fetch`] per registrable domain and per caller (`limited`, its address, when limits
/// are on). A `refresh` of keys the peer gave before takes one of [`super::KEY_REFRESHES`] instead and is due again only
/// after [`super::REFETCH_AFTER`], so no other traffic can stop it.
#[allow(clippy::result_large_err)]
async fn fetch_keys(s: &PortalState, host: &Host, limited: Option<&str>, refresh: bool) -> Result<Vec<super::keys::PublicKey>, Response> {
    let fed = s.federation();
    let unknown = || refused(Refusal::UnknownKey).into_response();
    let (gen, cached) = fed.admitting();
    let admitting = match cached {
        Some(a) => a,
        None => fed.set_admitting(gen, s.store.read(|tx| tx.fed_policies_enabled()).await.map_err(|e| ApiError(e).into_response())?),
    };
    let peer = policy::Peer::Remote(host.clone());
    if !admitting.iter().any(|p| p.reaches(&peer, None)) {
        return Err(unknown());
    }
    if let (Some(caller), false) = (limited, refresh) {
        let l = &s.inner.limiter;
        l.check(Class::FedFetch, &super::domain_of(host)).map_err(IntoResponse::into_response)?;
        l.check(Class::FedFetch, &format!("from {caller}")).map_err(IntoResponse::into_response)?;
    }
    if refresh {
        fed.refreshing(host);
    }
    let Ok(slot) = (if refresh { &fed.refreshes } else { &fed.lookups }).try_acquire() else {
        return Err(crate::ratelimit::Limited { retry_after_secs: 1 }.into_response());
    };
    let (state, h) = (s.clone(), host.clone());
    let got = tokio::task::spawn_blocking(move || state.federation().fetch_now(&h)).await;
    drop(slot);
    match got {
        Ok(Ok((_, keys))) => Ok(keys),
        Ok(Err(_)) => Err(unknown()),
        Err(e) => Err(ApiError(MiniError::internal(e.to_string())).into_response()),
    }
}

// ---------------------------------------------------------------- settings

fn portal_json(s: &PortalState) -> Value {
    let fed = s.federation();
    let ctx = fed.ctx();
    json!({"enabled": ctx.enabled, "host": ctx.host.as_ref().map(Host::as_str)})
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PolicyIn {
    pub enabled: bool,
    #[serde(default)]
    pub allow: Vec<String>,
    #[serde(default)]
    pub deny: Vec<String>,
}

fn policy_json(tx: &mut Tx<'_>, user: &User, org: &Org) -> MiniResult<Value> {
    let row = tx.fed_policy(&org.id)?;
    let p = row.as_ref().map(|r| r.policy.clone()).unwrap_or_default();
    let mut v = p.to_json_named(&mut |id| tx.org_by_id(id).ok().flatten().map(|o| o.slug));
    if let Some(r) = &row {
        v["updatedAt"] = json!(r.updated_at);
        v["updatedBy"] = json!(r.updated_by);
    }
    let can_edit = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    Ok(json!({"org": org.id, "policy": v, "canEdit": can_edit}))
}

/// `GET /orgs/{org}/federation`: any member reads whom the org exchanges mail with.
async fn get_org(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> Result<Json<Value>, ApiError> {
    let portal = portal_json(&s);
    let v = s
        .store
        .read(move |tx| {
            let o = find_org(tx, &org)?;
            perm::require(tx, &c.user, Perm::ReadOrg, &Target::Org(o.id.clone()))?;
            policy_json(tx, &c.user, &o)
        })
        .await?;
    Ok(Json(json!({"portal": portal, "org": v["org"], "policy": v["policy"], "canEdit": v["canEdit"]})))
}

/// `PUT /orgs/{org}/federation {enabled, allow, deny}`: org owners and admins.
/// `?expectedUpdatedAt=`: the `updatedAt` of the policy that was changed (0 when none was saved yet).
async fn put_org(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<SeenVersion>, JsonIn(b): JsonIn<PolicyIn>) -> Result<Json<Value>, ApiError> {
    let portal = portal_json(&s);
    let v = s
        .store
        .write(move |tx| {
            let o = find_org(tx, &org)?;
            perm::require(tx, &c.user, Perm::ManageOrg, &Target::Org(o.id.clone()))?;
            if let Some(seen) = q.expected_updated_at {
                let now = tx.fed_policy(&o.id)?.map(|r| r.updated_at);
                let current = policy_json(tx, &c.user, &o)?["policy"].take();
                crate::service::still_that_version(seen, now, "these settings", "policy", || current)?;
            }
            let mut org_id = |slug: &str| Ok(tx.org_by_slug(slug)?.map(|o| o.id));
            let (allow, deny) = (policy::parse_list("allow", &b.allow, &mut org_id)?, policy::parse_list("deny", &b.deny, &mut org_id)?);
            let p = policy::OrgPolicy { enabled: b.enabled, allow, deny };
            let detail = p.to_json();
            tx.fed_put_policy(&PolicyRow { org_id: o.id.clone(), policy: p, updated_by: c.user.id.clone(), updated_at: now_ms() })?;
            audit(tx, Some(&o.id), Some(&c.user), "federation.policy", "org", &o.id, detail)?;
            policy_json(tx, &c.user, &o)
        })
        .await?;
    s.federation().policies_changed();
    Ok(Json(json!({"portal": portal, "org": v["org"], "policy": v["policy"], "canEdit": v["canEdit"]})))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MeIn {
    /// An org id or slug the caller is active in; `null` goes back to the default (the oldest).
    pub receive_org: Option<String>,
}

fn org_brief(o: &Org) -> Value {
    json!({"id": o.id, "slug": o.slug, "name": o.name})
}

fn me_json(tx: &mut Tx<'_>, user: &User, portal: Value) -> MiniResult<Value> {
    let chosen = tx.fed_receive_org(&user.id)?;
    let receives = super::receive_org(tx, &user.id)?;
    let mut v = json!({
        "portal": portal, "receiveOrg": receives.as_ref().map(org_brief), "chosen": chosen,
        "address": format!("user:{}", user.id),
    });
    if let Some(h) = portal["host"].as_str() {
        v["address"] = json!(format!("user:{}@{h}", user.id));
    }
    Ok(v)
}

/// `GET /me/federation`: where outside mail reaches the caller, and their address as other portals write it.
async fn get_me(State(s): State<PortalState>, Auth(c): Auth) -> Result<Json<Value>, ApiError> {
    let portal = portal_json(&s);
    Ok(Json(s.store.read(move |tx| me_json(tx, &c.user, portal)).await?))
}

/// `PUT /me/federation {receiveOrg}`.
async fn put_me(State(s): State<PortalState>, Auth(c): Auth, JsonIn(b): JsonIn<MeIn>) -> Result<Json<Value>, ApiError> {
    let portal = portal_json(&s);
    let v = s
        .store
        .write(move |tx| {
            let org = match b.receive_org.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
                Some(k) => {
                    let o = find_org(tx, k)?;
                    if !super::active(tx, &o.id, &c.user.id)? {
                        return Err(MiniError::invalid("Choose an organisation you are an active member of."));
                    }
                    Some(o.id)
                }
                None => None,
            };
            tx.fed_put_receive_org(&c.user.id, org.as_deref(), now_ms())?;
            me_json(tx, &c.user, portal)
        })
        .await?;
    Ok(Json(v))
}
