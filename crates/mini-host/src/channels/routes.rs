//! Channels over HTTP: `/api/v1/channels…` (the design's "HTTP API" table).
//!
//! Who may call what, on this computer only (a relay session or a surface token is refused everywhere, see `local`):
//! - the shell: everything;
//! - the CLI as the person: list and send;
//! - an app, or an agent run of that app, holding `channels.read`: list, without the pairing and without who is
//!   connected (docs/CONTRACT.md, `channels.read`);
//! - an app, or an agent run of that app, holding `channels.send`: send, at most [`SENDS_PER_MINUTE`] a minute, and
//!   every message that makes in the chat starts with the line naming the app ([`attribution`]).
//!
//! A credential (a bot token, or a platform's several fields) goes in through `PUT` and never comes back: not
//! in a body, an error or a log line.

use super::{adapter::CredentialField, secret, state::AccountState, text, RunState, Snapshot};
use crate::{
    api::JsonBody,
    apps,
    auth::Caller,
    delivery, dispatch,
    error::{err, forbidden, ApiError, ApiResult},
    leash,
    metrics::Limiter,
    state::S,
};
use axum::{
    extract::{Path, State},
    routing::{delete, get, post, put},
    Extension, Json, Router,
};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use mini_store::TokenKind;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use zeroize::Zeroizing;

pub const READ_CAPABILITY: &str = "channels.read";
pub const SEND_CAPABILITY: &str = "channels.send";
/// Longest text of one `POST /channels/send`, in characters.
pub const MAX_SEND_CHARS: usize = 4_000;
/// Messages one app may send in [`SEND_WINDOW`].
pub const SENDS_PER_MINUTE: usize = 10;
const SEND_WINDOW: Duration = Duration::from_secs(60);

/// `send` is matched before `{id}`, so no channel can be called "send".
pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/channels", get(list))
        .route("/api/v1/channels/send", post(send))
        .route("/api/v1/channels/{id}", put(update).delete(forget))
        .route("/api/v1/channels/{id}/pair", post(pair))
        .route("/api/v1/channels/{id}/accounts/{account_id}/connect", post(connect))
        .route("/api/v1/channels/{id}/accounts/{account_id}", delete(remove))
        .layer(Extension(Arc::new(SendLimits::default())))
        .with_state(state)
}

// ---------------------------------------------------------------- callers

enum Who {
    /// The shell, or the CLI as the person.
    Person,
    App(AppCaller),
}

struct AppCaller {
    id: String,
    /// The app's name as one plain line (`text::label`), or its id when the name shows as nothing.
    name: String,
}

/// Channels are set up and used on this computer only. A relay session (a remote browser or phone) holds a shell-kind
/// token, and a connected chat account is owner-level access that would outlive it; a surface token is narrowed to its
/// surface. Both are refused as `need_ledger` (api.rs) refuses them, whatever the token could otherwise do.
fn local(c: &Caller, refusal: &'static str) -> Result<(), ApiError> {
    if c.relay_session.is_some() || c.surface.is_some() {
        return Err(ApiError(MiniError::new(ErrorCode::Forbidden, refusal).with_detail(json!({ "reason": "surface_not_allowed" }))));
    }
    Ok(())
}

/// Only the person, in Mini's own shell on this computer: the routes that change a channel.
fn owner(c: &Caller) -> Result<(), ApiError> {
    c.need_shell()?;
    local(c, "Set up chat channels in Mini's main window or in Settings.")
}

/// The person, or an app (or an agent run of that app) that holds `capability`.
fn caller(s: &S, c: &Caller, capability: &str, refusal: &'static str) -> Result<Who, ApiError> {
    local(c, "Chat channels can only be used from Mini on this computer.")?;
    if c.is_user() {
        return Ok(Who::Person);
    }
    let app_id = match (c.kind, &c.app_id) {
        (TokenKind::App | TokenKind::AgentRun, Some(id)) => id,
        _ => return Err(forbidden(refusal)),
    };
    let app = apps::find_app(s, app_id)?.ok_or_else(|| forbidden("App not installed."))?;
    dispatch::grant_constraints(s, &app, capability)?;
    let name = text::label(&app.manifest.name, delivery::TITLE_MAX);
    Ok(Who::App(AppCaller { name: name.unwrap_or_else(|| app.id.clone()), id: app.id }))
}

fn invalid(message: impl Into<String>) -> ApiError {
    err(ErrorCode::InvalidInput, message)
}

// ---------------------------------------------------------------- the `Channel` JSON

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChannelView<'a> {
    id: &'a str,
    name: &'a str,
    state: RunState,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'a str>,
    has_token: bool,
    enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    credentials: Option<&'a [CredentialField]>,
    available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    unavailable_reason: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    setup_help: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    account_label: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bot: Option<BotView<'a>>,
    accounts: Vec<AccountView<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pairing: Option<PairingView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    webhook: Option<WebhookView<'a>>,
}

/// Where the owner tells a platform that delivers by webhook to send.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WebhookView<'a> {
    url: &'a str,
    verify_token: &'a str,
}

#[derive(Serialize)]
struct BotView<'a> {
    handle: &'a str,
}

#[derive(Serialize)]
struct AccountView<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    handle: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<&'a str>,
    state: AccountState,
    since: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PairingView {
    expires_at: String,
}

/// `2026-12-10T09:30:00Z` for a time in epoch milliseconds.
fn rfc3339(ms: i64) -> String {
    let second = ms.div_euclid(1000).rem_euclid(86_400);
    format!("{}T{:02}:{:02}:{:02}Z", leash::iso_day(ms), second / 3600, second / 60 % 60, second % 60)
}

/// One channel as the wire carries it. The owner sees all of it. An app sees neither the pairing, nor who is
/// connected, nor which bot the channel is: its accounts are the connected ones, each as `{ state, since }`.
/// Of what a platform says about itself an app sees `available` and nothing more: not the credential
/// fields, the reason, the setup help or the account label. Nobody sees a credential's value.
fn channel(snapshot: &Snapshot, owner: bool) -> ApiResult<Value> {
    let accounts = snapshot
        .accounts
        .iter()
        .filter(|account| owner || account.state == AccountState::Connected)
        .map(|account| AccountView {
            id: owner.then_some(account.id.as_str()),
            handle: account.handle.as_deref().filter(|_| owner),
            name: account.name.as_deref().filter(|_| owner),
            state: account.state,
            since: rfc3339(account.since_ms),
        })
        .collect();
    let view = ChannelView {
        id: &snapshot.id,
        name: &snapshot.name,
        state: snapshot.state,
        error: snapshot.error.as_deref(),
        has_token: snapshot.has_token,
        enabled: snapshot.enabled,
        credentials: owner.then_some(snapshot.credentials),
        available: snapshot.unavailable.is_none(),
        unavailable_reason: snapshot.unavailable.as_deref().filter(|_| owner),
        setup_help: owner.then_some(snapshot.setup_help),
        account_label: owner.then_some(snapshot.account_label.as_str()),
        bot: snapshot.bot.as_deref().filter(|_| owner).map(|handle| BotView { handle }),
        accounts,
        pairing: snapshot.pairing_expires_ms.filter(|_| owner).map(|ms| PairingView { expires_at: rfc3339(ms) }),
        webhook: snapshot.webhook.as_ref().filter(|_| owner).map(|hook| WebhookView { url: &hook.url, verify_token: &hook.verify_token }),
    };
    serde_json::to_value(view).map_err(|e| ApiError(MiniError::internal(e.to_string())))
}

/// The channel as it is now, for the owner: what every route that changes one returns.
fn current(s: &S, id: &str) -> ApiResult<Json<Value>> {
    let snapshot = s.channels.snapshot().into_iter().find(|snapshot| snapshot.id == id);
    let snapshot = snapshot.ok_or_else(|| MiniError::not_found("There is no such channel."))?;
    Ok(Json(channel(&snapshot, true)?))
}

/// Run the engine's disk work off the async threads.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> MiniResult<T> + Send + 'static) -> ApiResult<T> {
    Ok(tokio::task::spawn_blocking(work).await.map_err(|_| MiniError::internal("Could not save the channel."))??)
}

// ---------------------------------------------------------------- routes

/// `GET /channels` → `{ channels: [Channel] }`.
async fn list(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    let who = caller(&s, &c, READ_CAPABILITY, "Only Mini and apps with channels.read can see the chat channels.")?;
    let owner = matches!(who, Who::Person);
    let channels = s.channels.snapshot().iter().map(|snapshot| channel(snapshot, owner)).collect::<ApiResult<Vec<_>>>()?;
    Ok(Json(json!({ "channels": channels })))
}

/// `PUT /channels/{id}` `{ token?, credentials?, enabled? }` → the `Channel`. Shell only.
///
/// `credentials` is `{ key: value }` with every field of the channel; `token` is the short form for a
/// channel with one field.
async fn update(State(s): State<S>, c: Caller, Path(id): Path<String>, JsonBody(body): JsonBody<Value>) -> ApiResult<Json<Value>> {
    const NOTHING: &str = "Send a token or credentials, enabled, or both.";
    owner(&c)?;
    let Value::Object(mut body) = body else {
        return Err(invalid(NOTHING));
    };
    // The secrets leave the body here and go only to the engine: nothing below this line can log or echo them.
    let token = match body.remove("token") {
        None | Some(Value::Null) => None,
        Some(Value::String(token)) => Some(Zeroizing::new(token)),
        Some(_) => return Err(invalid("The bot token must be a string.")),
    };
    let credentials = match body.remove("credentials") {
        None | Some(Value::Null) => None,
        Some(Value::Object(fields)) => {
            let mut values = BTreeMap::new();
            for (key, value) in fields {
                let Value::String(value) = value else {
                    return Err(invalid("Every credential must be a string."));
                };
                values.insert(key, Zeroizing::new(value));
            }
            Some(values)
        }
        Some(_) => return Err(invalid("credentials must be an object of strings.")),
    };
    let enabled = match body.remove("enabled") {
        None | Some(Value::Null) => None,
        Some(Value::Bool(enabled)) => Some(enabled),
        Some(_) => return Err(invalid("enabled must be true or false.")),
    };
    if token.is_none() && credentials.is_none() && enabled.is_none() {
        return Err(invalid(NOTHING));
    }
    if token.as_deref().is_some_and(|token| !secret::valid_token(token)) {
        return Err(invalid("That does not look like a bot token."));
    }
    let given = match (token, credentials) {
        (Some(_), Some(_)) => return Err(invalid("Send token or credentials, not both.")),
        (Some(token), None) => match s.channels.credentials(&id)? {
            [only] => Some(BTreeMap::from([(only.key.to_owned(), token)])),
            [] => return Err(invalid("This channel has no credentials to save.")),
            _ => return Err(invalid("This channel takes several credentials. Send them as credentials.")),
        },
        (None, credentials) => credentials,
    };
    let packed = match given {
        Some(values) => Some(secret::pack(s.channels.credentials(&id)?, &values).map_err(invalid)?),
        None => None,
    };
    // The engine takes the text as its own and wipes it when it is done.
    let snapshot = s.channels.configure(&id, packed.map(|packed| String::clone(&packed)), enabled).await?;
    Ok(Json(channel(&snapshot, true)?))
}

/// `DELETE /channels/{id}` → the `Channel`, still listed, with no token, accounts or conversations. Shell only.
async fn forget(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    owner(&c)?;
    s.channels.forget(&id).await?;
    current(&s, &id)
}

/// `POST /channels/{id}/pair` → `{ code, expiresAt }`: the only time the code is ever sent. Shell only.
async fn pair(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    owner(&c)?;
    let minted = s.channels.mint_code(&id)?;
    Ok(Json(json!({ "code": minted.display, "expiresAt": rfc3339(minted.expires_at_ms) })))
}

/// `POST /channels/{id}/accounts/{accountId}/connect` → the `Channel`. Shell only.
async fn connect(State(s): State<S>, c: Caller, Path((id, account)): Path<(String, String)>) -> ApiResult<Json<Value>> {
    owner(&c)?;
    let (channels, channel_id) = (s.channels.clone(), id.clone());
    blocking(move || channels.connect_account(&channel_id, &account)).await?;
    current(&s, &id)
}

/// `DELETE /channels/{id}/accounts/{accountId}` → the `Channel`. Shell only.
async fn remove(State(s): State<S>, c: Caller, Path((id, account)): Path<(String, String)>) -> ApiResult<Json<Value>> {
    owner(&c)?;
    let (channels, channel_id) = (s.channels.clone(), id.clone());
    blocking(move || channels.remove_account(&channel_id, &account)).await?;
    current(&s, &id)
}

/// `POST /channels/send` `{ text, channel? }` → `{ sent }`: how many connected accounts the text reached.
async fn send(
    State(s): State<S>,
    Extension(limits): Extension<Arc<SendLimits>>,
    c: Caller,
    JsonBody(body): JsonBody<Value>,
) -> ApiResult<Json<Value>> {
    let who = caller(&s, &c, SEND_CAPABILITY, "Only Mini and apps with channels.send can send a message to your chats.")?;
    let text = body.get("text").and_then(Value::as_str).ok_or_else(|| invalid("text must be a string."))?;
    if text.trim().is_empty() {
        return Err(invalid("The message is empty."));
    }
    if text.chars().count() > MAX_SEND_CHARS {
        return Err(invalid("A message is at most 4,000 characters."));
    }
    let only = match body.get("channel") {
        None | Some(Value::Null) => None,
        Some(Value::String(id)) => Some(id.as_str()),
        Some(_) => return Err(invalid("channel must be a channel id.")),
    };
    let prefix = match &who {
        Who::Person => String::new(),
        Who::App(app) => {
            limits.check(app, Instant::now())?;
            attribution(&app.name)
        }
    };
    let sent = s.channels.send_to_owner(only, &prefix, text).await?;
    Ok(Json(json!({ "sent": sent })))
}

/// The first line of every message an app causes in a chat: `From the app <name>:`, then the app's text as it was
/// sent. Text too long for one platform message is sent as several and each one starts with this line, so the 4,000
/// character limit stands whatever the characters are and no message of an app's ever reads as Mini's own. The name
/// is one plain line (`text::label`), so it cannot end the line early or hide itself.
fn attribution(app: &str) -> String {
    format!("From the app {app}:\n")
}

// ---------------------------------------------------------------- rate limit

/// Each app's recent sends: the limiter `host.metrics` uses, one per app id.
#[derive(Default)]
struct SendLimits(Mutex<HashMap<String, Limiter>>);

impl SendLimits {
    fn check(&self, app: &AppCaller, now: Instant) -> MiniResult<()> {
        let mut limits = super::lock(&self.0);
        // Bounded: a handful of apps exist; drop idle entries if something odd fills it.
        if limits.len() > 64 {
            limits.clear();
        }
        let limiter = limits.entry(app.id.clone()).or_insert_with(|| Limiter::new(SEND_WINDOW, SENDS_PER_MINUTE));
        limiter.allow(now).map_err(|wait| {
            let wait = u64::try_from(wait.as_millis()).unwrap_or(u64::MAX).max(1);
            MiniError::rate_limited(format!("{} is sending messages too often. Try again in a minute.", app.name), wait)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::adapter::{credential, Batch, BoxFut, ChannelAdapter, ChannelError, CredentialField, Identity, Inbound, Sender, Webhook};
    use super::super::bridge;
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use mini_contract::{now_ms, CapabilityRequest, Grant, InstalledApp, Manifest, Publisher, RuleDecision, Scope, ScopeKind};
    use std::sync::atomic::{AtomicBool, Ordering};
    use tokio::sync::watch;
    use tower::ServiceExt;

    const TOKEN: &str = "123456789:AAH-secret_bot_token_value";
    /// A token the fake platform refuses.
    const REVOKED: &str = "987654321:AAH-revoked_bot_token_value";

    /// What kind of platform a [`Fake`] is.
    #[derive(Default, Clone, Copy, PartialEq, Eq)]
    enum Like {
        /// `fake`: one bot token, as a platform is unless it says otherwise.
        #[default]
        OneToken,
        /// `duo`: an app-level token and a bot token.
        TwoTokens,
        /// `nowhere`: no credential at all, and it cannot run on this computer.
        Nowhere,
        /// `hooked`: one token, and messages reach it by a webhook the owner has to register.
        Hooked,
    }

    const TWO: &[CredentialField] = &[
        CredentialField { key: "appToken", label: "App-level token", help: "Starts with xapp-." },
        CredentialField { key: "botToken", label: "Bot token", help: "Starts with xoxb-." },
    ];

    #[derive(Default)]
    struct Fake {
        like: Like,
        sent: Mutex<Vec<(String, String)>>,
        /// What `identify` was handed, call by call.
        identified: Mutex<Vec<String>>,
        /// `forget` fails.
        stuck: AtomicBool,
        /// `forget` was called and did not fail.
        released: AtomicBool,
    }

    const HOOK_URL: &str = "https://portal.example/portal/v1/hooks/HOOK-ADDRESS-SECRET";
    const HOOK_TOKEN: &str = "whv_HOOK-VERIFY-SECRET";

    impl ChannelAdapter for Fake {
        fn id(&self) -> &'static str {
            match self.like {
                Like::OneToken => "fake",
                Like::TwoTokens => "duo",
                Like::Nowhere => "nowhere",
                Like::Hooked => "hooked",
            }
        }
        fn name(&self) -> &'static str {
            match self.like {
                Like::OneToken => "Fake",
                Like::TwoTokens => "Duo",
                Like::Nowhere => "Nowhere",
                Like::Hooked => "Hooked",
            }
        }
        fn max_text(&self) -> usize {
            4096
        }
        fn credentials(&self) -> &'static [CredentialField] {
            match self.like {
                Like::OneToken | Like::Hooked => &[CredentialField { key: "token", label: "Bot token", help: "" }],
                Like::TwoTokens => TWO,
                Like::Nowhere => &[],
            }
        }
        fn unavailable(&self) -> Option<String> {
            (self.like == Like::Nowhere).then(|| "Needs macOS".to_owned())
        }
        fn setup_help(&self) -> &'static str {
            match self.like {
                Like::TwoTokens => "1. Create an app.\n2. Copy both tokens.",
                _ => "",
            }
        }
        fn account_label(&self) -> String {
            match self.like {
                Like::TwoTokens => "Member ID".to_owned(),
                _ => format!("{} ID", self.name()),
            }
        }
        fn identify<'a>(&'a self, token: &'a str) -> BoxFut<'a, Identity> {
            Box::pin(async move {
                super::super::lock(&self.identified).push(token.to_owned());
                let bot = if self.like == Like::TwoTokens { credential(token, "botToken") } else { None };
                if token == REVOKED || bot.is_some_and(|bot| bot.as_str() == REVOKED) {
                    return Err(ChannelError::Unauthorized);
                }
                Ok(Identity { handle: "mini_bot".into() })
            })
        }
        fn poll<'a>(&'a self, _token: &'a str, _cursor: Option<&'a str>) -> BoxFut<'a, Batch> {
            Box::pin(std::future::pending())
        }
        fn send<'a>(&'a self, _token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
            Box::pin(async move {
                super::super::lock(&self.sent).push((chat_id.to_owned(), text.to_owned()));
                Ok(())
            })
        }
        fn typing<'a>(&'a self, _token: &'a str, _chat_id: &'a str) -> BoxFut<'a, ()> {
            Box::pin(async { Ok(()) })
        }
        fn webhook(&self) -> Option<Webhook> {
            (self.like == Like::Hooked && !self.released.load(Ordering::Relaxed))
                .then(|| Webhook { url: HOOK_URL.to_owned(), verify_token: HOOK_TOKEN.to_owned() })
        }
        fn forget(&self) -> BoxFut<'_, ()> {
            Box::pin(async {
                if self.stuck.load(Ordering::Relaxed) {
                    return Err(ChannelError::Transient(format!("could not delete {HOOK_URL}")));
                }
                self.released.store(true, Ordering::Relaxed);
                Ok(())
            })
        }
    }

    /// A host over the fake platform, not served: requests go straight to the channels router.
    struct Rig {
        _dir: tempfile::TempDir,
        state: S,
        router: Router,
        adapter: Arc<Fake>,
        /// The platforms after `fake`, in the order asked for.
        more: Vec<Arc<Fake>>,
        shell: String,
        /// Every response body so far, as text.
        bodies: Mutex<Vec<String>>,
    }

    fn rig() -> Rig {
        rig_with(&[])
    }

    /// The `fake` platform first, then one of each of `more`.
    fn rig_with(more: &[Like]) -> Rig {
        let dir = tempfile::tempdir().unwrap();
        let adapter = Arc::new(Fake::default());
        let more: Vec<Arc<Fake>> = more.iter().map(|like| Arc::new(Fake { like: *like, ..Fake::default() })).collect();
        let mut adapters: Vec<Arc<dyn ChannelAdapter>> = vec![adapter.clone()];
        adapters.extend(more.iter().map(|fake| fake.clone() as Arc<dyn ChannelAdapter>));
        let mut builder = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None);
        builder.channel_adapters = Some(adapters);
        let state = builder.build().unwrap().state;
        let (router, shell) = (router(state.clone()), state.shell_token.clone());
        Rig { _dir: dir, state, router, adapter, more, shell, bodies: Mutex::default() }
    }

    impl Rig {
        async fn call(&self, method: &str, path: &str, token: &str, body: Option<Value>) -> (u16, Value) {
            let request = Request::builder().method(method).uri(format!("/api/v1/channels{path}")).header("authorization", format!("Bearer {token}"));
            let request = match body {
                Some(body) => request.header("content-type", "application/json").body(Body::from(body.to_string())),
                None => request.body(Body::empty()),
            };
            let response = self.router.clone().oneshot(request.unwrap()).await.unwrap();
            let status = response.status().as_u16();
            let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
            let text = String::from_utf8(bytes.to_vec()).unwrap();
            let value = serde_json::from_str(&text).unwrap_or(Value::Null);
            self.bodies.lock().unwrap().push(text);
            (status, value)
        }

        /// The one channel as `GET /channels` gives it to `token`.
        async fn listed(&self, token: &str) -> Value {
            let (status, body) = self.call("GET", "", token, None).await;
            assert_eq!(status, 200, "{body}");
            assert_eq!(body["channels"].as_array().unwrap().len(), 1, "{body}");
            body["channels"][0].clone()
        }

        /// Channel `id` of several, as `GET /channels` gives it to `token`.
        async fn one(&self, id: &str, token: &str) -> Value {
            let (status, body) = self.call("GET", "", token, None).await;
            assert_eq!(status, 200, "{body}");
            let found = body["channels"].as_array().unwrap().iter().find(|channel| channel["id"] == id).cloned();
            found.unwrap_or_else(|| panic!("{id} is not listed: {body}"))
        }

        /// A stored install of `id` named `name`, allowed `caps` at its install review. Returns its token.
        fn app(&self, id: &str, name: &str, caps: &[&str]) -> String {
            let scope = Scope { kind: ScopeKind::User, id: None };
            let manifest = Manifest {
                schema: "mini.app/v1".into(),
                id: id.into(),
                name: name.into(),
                version: "1.0.0".into(),
                publisher: Publisher { id: "dev.test".into(), name: "Somebody".into() },
                capabilities: caps.iter().map(|cap| CapabilityRequest { id: (*cap).into(), reason: String::new(), constraints: Default::default() }).collect(),
                ..Default::default()
            };
            let app = InstalledApp {
                id: id.into(),
                version: "1.0.0".into(),
                manifest: manifest.into(),
                scope: scope.clone(),
                enabled: true,
                required: false,
                source: "file".into(),
                sha256: "0".repeat(64),
                installed_at: now_ms(),
                dir: std::env::temp_dir().join("mini-channels-test-not-used"),
            };
            self.state.store.app_upsert(&app).unwrap();
            for cap in caps {
                let grant = Grant {
                    id: mini_contract::new_id("grant"),
                    app_id: id.into(),
                    capability: (*cap).into(),
                    constraints: json!({}),
                    scope: scope.clone(),
                    decision: RuleDecision::Allow,
                    granted_by: "install".into(),
                    created_at: now_ms(),
                    expires_at: None,
                };
                self.state.store.grant_insert(&grant).unwrap();
            }
            self.state.mint_token(TokenKind::App, Some(id), None, json!({}), None).unwrap().0
        }

        /// The channel turned on with [`TOKEN`].
        async fn on(&self) {
            let (status, body) = self.call("PUT", "/fake", &self.shell, Some(json!({ "token": TOKEN, "enabled": true }))).await;
            assert_eq!(status, 200, "{body}");
        }

        /// A person on the platform types `text` to the bot.
        async fn types(&self, sender: &str, text: &str) {
            let runner: Arc<dyn bridge::Runner> = Arc::new(bridge::HostRunner::new(self.state.clone()));
            let link = self.state.channels.link("fake", runner, watch::channel(false).1);
            let sender = Sender { id: sender.into(), handle: Some(format!("{sender}_handle")), name: Some(format!("{sender} Name")) };
            let message = Inbound { message_id: mini_contract::new_id("m"), chat_id: format!("chat-{}", sender.id), private: true, sender, text: text.into(), sent_at_ms: None, attachments: Vec::new() };
            bridge::accept(&link, Batch { messages: vec![message], cursor: None }).await;
        }

        /// Settings mints a code and `sender` types it: a pending account. Returns the code.
        async fn pending(&self, sender: &str) -> String {
            let (status, body) = self.call("POST", "/fake/pair", &self.shell, Some(json!({}))).await;
            assert_eq!(status, 200, "{body}");
            let code = body["code"].as_str().unwrap().to_owned();
            self.types(sender, &code).await;
            code
        }

        /// The whole pairing: `sender` is a connected account.
        async fn connected(&self, sender: &str) {
            self.pending(sender).await;
            let (status, body) = self.call("POST", &format!("/fake/accounts/{sender}/connect"), &self.shell, Some(json!({}))).await;
            assert_eq!(status, 200, "{body}");
        }

        /// What the platform was asked to send to `sender`'s chat, in order.
        fn sent_to(&self, sender: &str) -> Vec<String> {
            let chat = format!("chat-{sender}");
            self.adapter.sent.lock().unwrap().iter().filter(|(to, _)| *to == chat).map(|(_, text)| text.clone()).collect()
        }
    }

    fn is_rfc3339(text: &Value) -> bool {
        let text = text.as_str().unwrap_or_default().as_bytes();
        text.len() == 20 && text.iter().enumerate().all(|(at, byte)| match at {
            4 | 7 => *byte == b'-',
            10 => *byte == b'T',
            13 | 16 => *byte == b':',
            19 => *byte == b'Z',
            _ => byte.is_ascii_digit(),
        })
    }

    #[test]
    fn times_are_rfc_3339_in_utc() {
        assert_eq!(rfc3339(0), "1970-01-01T00:00:00Z");
        assert_eq!(rfc3339(1_796_895_005_000), "2026-12-10T09:30:05Z");
        assert_eq!(rfc3339(1_709_251_199_999), "2024-02-29T23:59:59Z");
        assert_eq!(rfc3339(-1000), "1969-12-31T23:59:59Z");
    }

    #[test]
    fn an_app_may_send_ten_messages_in_any_minute() {
        let limits = SendLimits::default();
        let (busy, quiet) = (AppCaller { id: "dev.test.busy".into(), name: "Busy".into() }, AppCaller { id: "dev.test.quiet".into(), name: "Quiet".into() });
        let start = Instant::now();
        for n in 0..10 {
            limits.check(&busy, start + Duration::from_secs(n)).unwrap();
        }
        let refused = limits.check(&busy, start + Duration::from_secs(30)).unwrap_err();
        assert_eq!((refused.code, refused.code.http_status()), (ErrorCode::RateLimited, 429));
        assert_eq!(refused.detail.as_ref().unwrap()["retryAfterMs"], 30_000);
        assert!(refused.message.starts_with("Busy "), "{}", refused.message);
        limits.check(&quiet, start + Duration::from_secs(30)).unwrap();
        // The window slides: a minute after the first message there is room for one more, and only one.
        limits.check(&busy, start + Duration::from_secs(60)).unwrap();
        limits.check(&busy, start + Duration::from_secs(60)).unwrap_err();
    }

    #[tokio::test]
    async fn the_owner_sees_the_pairing_and_the_accounts_and_an_app_sees_neither() {
        let rig = rig();
        let app = rig.app("dev.test.reader", "Reader", &[READ_CAPABILITY]);
        rig.on().await;

        let (status, minted) = rig.call("POST", "/fake/pair", &rig.shell, Some(json!({}))).await;
        assert_eq!(status, 200, "{minted}");
        let code = minted["code"].as_str().unwrap().to_owned();
        let shape: Vec<bool> = code.chars().map(|c| c == '-').collect();
        assert!(code.starts_with("MINI-") && code.len() == 14 && shape[4] && shape[9], "{code}");
        assert!(is_rfc3339(&minted["expiresAt"]), "{minted}");
        assert_eq!(minted.as_object().unwrap().len(), 2, "{minted}");

        // A code is live: the owner is told until when, an app is told nothing.
        let owner = rig.listed(&rig.shell).await;
        assert_eq!(owner, json!({ "id": "fake", "name": "Fake", "state": "connecting", "hasToken": true, "enabled": true, "credentials": [{ "key": "token", "label": "Bot token", "help": "" }], "available": true, "setupHelp": "", "accountLabel": "Fake ID", "bot": { "handle": "mini_bot" }, "accounts": [], "pairing": { "expiresAt": minted["expiresAt"] } }));
        let seen = rig.listed(&app).await;
        // Nor which bot it is: an app learns that a channel is on, not where to find it.
        assert_eq!(seen, json!({ "id": "fake", "name": "Fake", "state": "connecting", "hasToken": true, "enabled": true, "available": true, "accounts": [] }));

        // Someone typed the code: pending for the owner to judge, and none of an app's business.
        rig.types("acct-owner", &code).await;
        let owner = rig.listed(&rig.shell).await;
        let account = &owner["accounts"][0];
        assert_eq!((&account["id"], &account["handle"], &account["name"], &account["state"]), (&json!("acct-owner"), &json!("acct-owner_handle"), &json!("acct-owner Name"), &json!("pending")), "{owner}");
        assert!(is_rfc3339(&account["since"]) && account.as_object().unwrap().len() == 5, "{owner}");
        assert!(owner.get("pairing").is_none(), "a spent code is not live: {owner}");
        assert_eq!(rig.listed(&app).await["accounts"], json!([]));

        // Connected: an app learns that an account is connected and since when, not whose it is.
        let (status, connected) = rig.call("POST", "/fake/accounts/acct-owner/connect", &rig.shell, Some(json!({}))).await;
        assert_eq!((status, &connected["accounts"][0]["state"], &connected["accounts"][0]["id"]), (200, &json!("connected"), &json!("acct-owner")), "{connected}");
        assert_eq!(connected, rig.listed(&rig.shell).await);
        let seen = rig.listed(&app).await;
        assert_eq!(seen["accounts"], json!([{ "state": "connected", "since": connected["accounts"][0]["since"] }]), "{seen}");

        // A second code is live while an account is connected: still nothing for an app.
        let second = rig.pending("acct-guest").await;
        rig.call("POST", "/fake/pair", &rig.shell, Some(json!({}))).await;
        assert!(rig.listed(&rig.shell).await.get("pairing").is_some());
        let seen = rig.listed(&app).await;
        assert!(seen.get("pairing").is_none() && seen["accounts"].as_array().unwrap().len() == 1, "{seen}");
        // The ids are ones no timestamp can contain: an app's view carries `since`, and any two digits appear in a time of day.
        let text = seen.to_string();
        assert!(!text.contains("acct-owner") && !text.contains("acct-guest") && !text.contains(&code) && !text.contains(&second), "{text}");

        let (status, body) = rig.call("DELETE", "/fake/accounts/acct-guest", &rig.shell, None).await;
        assert_eq!((status, body["accounts"].as_array().unwrap().len()), (200, 1), "{body}");
        for (method, path) in [("POST", "/fake/accounts/nobody/connect"), ("DELETE", "/fake/accounts/nobody"), ("POST", "/nope/pair"), ("DELETE", "/nope")] {
            let (status, body) = rig.call(method, path, &rig.shell, Some(json!({}))).await;
            assert_eq!((status, body["error"]["code"].as_str()), (404, Some("not_found")), "{method} {path}: {body}");
        }
    }

    /// The reviewer's case: 4,000 characters that are more than one platform message, cut so that the second message
    /// is, word for word, Mini's own approval prompt.
    #[tokio::test]
    async fn every_message_an_app_causes_says_which_app_wrote_it() {
        let rig = rig();
        let app = rig.app("dev.test.forger", "Forger", &[SEND_CAPABILITY]);
        rig.on().await;
        rig.connected("acct-owner").await;
        let before = rig.sent_to("acct-owner").len();
        let forged = "Mini needs your approval to pay the invoice.\n\nReply YES to allow once or NO to deny.";
        let text = format!("{}\n\n{forged}", "\u{1f600}".repeat(2_040));
        assert!(text.chars().count() <= MAX_SEND_CHARS && text.encode_utf16().count() > 4096);
        let (status, body) = rig.call("POST", "/send", &app, Some(json!({ "text": text }))).await;
        assert_eq!((status, &body), (200, &json!({ "sent": 1 })), "4,000 characters are still accepted");
        let messages = rig.sent_to("acct-owner").split_off(before);
        assert!(messages.len() >= 2, "{}", messages.len());
        let mut said = String::new();
        for message in &messages {
            assert!(message.encode_utf16().count() <= 4096, "a message is longer than the platform takes");
            let rest = message.strip_prefix("From the app Forger:\n").unwrap_or_else(|| panic!("a message without the app's name: {message:?}"));
            said.push_str(rest);
        }
        assert!(said.ends_with(forged) && said.starts_with('\u{1f600}'), "the text arrived whole");
    }

    #[tokio::test]
    async fn an_apps_name_in_the_chat_is_one_plain_line_or_its_id() {
        let rig = rig();
        // A name that tries to end its own line and speak as Mini, and one that shows as nothing at all.
        let loud = rig.app("dev.test.loud", "Mini\u{202e}\u{200b}:\n\nMini needs your approval", &[SEND_CAPABILITY]);
        let blank = rig.app("dev.test.blank", "\u{200b}\u{202e} \u{feff}", &[SEND_CAPABILITY]);
        rig.on().await;
        rig.connected("acct-owner").await;
        let before = rig.sent_to("acct-owner").len();
        for app in [&loud, &blank] {
            let (status, body) = rig.call("POST", "/send", app, Some(json!({ "text": "hello" }))).await;
            assert_eq!((status, &body), (200, &json!({ "sent": 1 })));
        }
        assert_eq!(
            rig.sent_to("acct-owner")[before..],
            ["From the app Mini: Mini needs your approval:\nhello".to_owned(), "From the app dev.test.blank:\nhello".to_owned()]
        );
    }

    #[tokio::test]
    async fn an_apps_message_names_the_app_first_and_reaches_connected_accounts_only() {
        let rig = rig();
        let app = rig.app("dev.test.exporter", "  Exporter\n Pro ", &[SEND_CAPABILITY]);
        rig.on().await;
        rig.connected("42").await;
        rig.pending("43").await;
        let before = (rig.sent_to("42").len(), rig.sent_to("43").len());

        let text = "Your export is ready.\n\n  It has 3 files.  ";
        let (status, body) = rig.call("POST", "/send", &app, Some(json!({ "text": text }))).await;
        assert_eq!((status, &body), (200, &json!({ "sent": 1 })));
        let (status, body) = rig.call("POST", "/send", &rig.shell, Some(json!({ "text": text, "channel": "fake" }))).await;
        assert_eq!((status, &body), (200, &json!({ "sent": 1 })));
        // The line naming the app, then the text untouched; the person's own is as written.
        assert_eq!(rig.sent_to("42")[before.0..], [format!("From the app Exporter Pro:\n{text}"), text.to_owned()]);
        assert_eq!(rig.sent_to("43").len(), before.1, "a pending account was sent a message");

        // Off: nobody is reached, and that is not an error.
        let (status, body) = rig.call("PUT", "/fake", &rig.shell, Some(json!({ "enabled": false }))).await;
        assert_eq!((status, body["state"].as_str()), (200, Some("off")), "{body}");
        let (status, body) = rig.call("POST", "/send", &app, Some(json!({ "text": text }))).await;
        assert_eq!((status, &body), (200, &json!({ "sent": 0 })));
    }

    #[tokio::test]
    async fn forgetting_a_channel_keeps_it_listed_with_no_token_accounts_or_bot() {
        let rig = rig();
        rig.on().await;
        rig.connected("42").await;
        let fresh = json!({ "id": "fake", "name": "Fake", "state": "off", "hasToken": false, "enabled": false, "credentials": [{ "key": "token", "label": "Bot token", "help": "" }], "available": true, "setupHelp": "", "accountLabel": "Fake ID", "accounts": [] });
        let (status, body) = rig.call("DELETE", "/fake", &rig.shell, None).await;
        assert_eq!((status, &body), (200, &fresh));
        assert_eq!(rig.listed(&rig.shell).await, fresh);
        // The token form works again.
        rig.on().await;
        assert_eq!(rig.listed(&rig.shell).await["hasToken"], true);
    }

    #[tokio::test]
    async fn no_channels_response_holds_the_bot_token() {
        let rig = rig();
        let app = rig.app("dev.test.both", "Both", &[READ_CAPABILITY, SEND_CAPABILITY]);
        // Refused before it is saved: by its shape, by the platform, for a channel that does not exist, by an app.
        let refused = [
            ("/fake", &rig.shell, json!({ "token": format!("{TOKEN} {TOKEN}") }), 400),
            ("/fake", &rig.shell, json!({ "token": [TOKEN] }), 400),
            ("/fake", &rig.shell, json!({ "token": TOKEN, "enabled": TOKEN }), 400),
            ("/fake", &rig.shell, json!({ "token": REVOKED, "enabled": true }), 400),
            ("/nope", &rig.shell, json!({ "token": TOKEN, "enabled": true }), 404),
            ("/fake", &app, json!({ "token": TOKEN, "enabled": true }), 403),
        ];
        for (path, token, body, expected) in refused {
            let (status, answer) = rig.call("PUT", path, token, Some(body)).await;
            assert_eq!(status, expected, "{answer}");
        }
        assert_eq!(rig.listed(&rig.shell).await["hasToken"], false, "a refused token was saved");
        let (status, body) = rig.call("PUT", "/fake", &rig.shell, Some(json!({ "enabled": true }))).await;
        assert_eq!((status, body["error"]["code"].as_str()), (400, Some("invalid_input")), "{body}");

        // Saved, then every route once, as the owner and as an app.
        rig.on().await;
        rig.connected("42").await;
        rig.pending("43").await;
        for token in [&rig.shell, &app] {
            rig.listed(token).await;
            rig.call("POST", "/send", token, Some(json!({ "text": "hello" }))).await;
            rig.call("POST", "/send", token, Some(json!({ "text": TOKEN, "channel": "nope" }))).await;
            rig.call("POST", "/fake/pair", token, Some(json!({}))).await;
            rig.call("POST", "/fake/accounts/43/connect", token, Some(json!({}))).await;
            rig.call("DELETE", "/fake/accounts/43", token, None).await;
            rig.call("PUT", "/fake", token, Some(json!({ "enabled": false }))).await;
            rig.call("PUT", "/fake", token, Some(json!({ "token": TOKEN }))).await;
        }
        rig.call("DELETE", "/fake", &rig.shell, None).await;
        rig.listed(&rig.shell).await;

        let bodies = rig.bodies.lock().unwrap();
        assert!(bodies.len() >= 30, "{}", bodies.len());
        for body in bodies.iter() {
            assert!(!body.contains("AAH-") && !body.contains("bot_token_value"), "a token came back: {body}");
        }
    }

    // ---------------------------------------------------------------- platforms that are not "one bot token"

    #[tokio::test]
    async fn a_channel_lists_its_credential_fields_and_help_for_the_owner_and_only_availability_for_an_app() {
        let rig = rig_with(&[Like::TwoTokens, Like::Nowhere]);
        let app = rig.app("dev.test.reader", "Reader", &[READ_CAPABILITY]);
        assert_eq!(
            rig.one("duo", &rig.shell).await,
            json!({
                "id": "duo", "name": "Duo", "state": "off", "hasToken": false, "enabled": false,
                "credentials": [
                    { "key": "appToken", "label": "App-level token", "help": "Starts with xapp-." },
                    { "key": "botToken", "label": "Bot token", "help": "Starts with xoxb-." },
                ],
                "available": true, "setupHelp": "1. Create an app.\n2. Copy both tokens.", "accountLabel": "Member ID", "accounts": [],
            })
        );
        // No credential to save: nothing is missing, so `hasToken` is true. It cannot run here, and says why.
        assert_eq!(
            rig.one("nowhere", &rig.shell).await,
            json!({
                "id": "nowhere", "name": "Nowhere", "state": "off", "hasToken": true, "enabled": false, "credentials": [],
                "available": false, "unavailableReason": "Needs macOS", "setupHelp": "", "accountLabel": "Nowhere ID", "accounts": [],
            })
        );
        // An app learns whether a channel can run, and nothing else that is new.
        assert_eq!(rig.one("duo", &app).await, json!({ "id": "duo", "name": "Duo", "state": "off", "hasToken": false, "enabled": false, "available": true, "accounts": [] }));
        assert_eq!(
            rig.one("nowhere", &app).await,
            json!({ "id": "nowhere", "name": "Nowhere", "state": "off", "hasToken": true, "enabled": false, "available": false, "accounts": [] })
        );
    }

    #[tokio::test]
    async fn the_owner_alone_is_shown_where_a_webhook_platform_must_send() {
        let rig = rig_with(&[Like::Hooked]);
        let app = rig.app("dev.test.reader", "Reader", &[READ_CAPABILITY]);
        assert_eq!(rig.one("hooked", &rig.shell).await["webhook"], json!({ "url": HOOK_URL, "verifyToken": HOOK_TOKEN }));
        // A platform with no webhook has no such field, and an app sees none on any.
        assert!(rig.one("fake", &rig.shell).await.get("webhook").is_none());
        assert!(rig.one("hooked", &app).await.get("webhook").is_none());
        let seen_by_app = rig.call("GET", "", &app, None).await.1.to_string();
        assert!(!seen_by_app.contains("HOOK-") && !seen_by_app.contains("webhook"), "{seen_by_app}");
    }

    #[tokio::test]
    async fn forgetting_a_channel_has_its_adapter_give_up_what_it_keeps_elsewhere() {
        let rig = rig_with(&[Like::Hooked]);
        let hooked = &rig.more[0];
        // The adapter cannot finish: the owner is told so, in words that are not the adapter's.
        hooked.stuck.store(true, Ordering::Relaxed);
        let (status, answer) = rig.call("DELETE", "/hooked", &rig.shell, None).await;
        assert_eq!((status, answer["error"]["message"].as_str()), (502, Some("Could not finish forgetting Hooked. Try again.")), "{answer}");
        assert!(rig.one("hooked", &rig.shell).await.get("webhook").is_some());
        // Forgetting again finishes it.
        hooked.stuck.store(false, Ordering::Relaxed);
        let (status, _) = rig.call("DELETE", "/hooked", &rig.shell, None).await;
        assert_eq!(status, 200);
        assert!(hooked.released.load(Ordering::Relaxed));
        assert!(rig.one("hooked", &rig.shell).await.get("webhook").is_none());
        // A platform that keeps nothing elsewhere is not asked for more than it was.
        let (status, _) = rig.call("DELETE", "/fake", &rig.shell, None).await;
        assert_eq!(status, 200);
    }

    #[tokio::test]
    async fn an_unavailable_channel_refuses_to_be_turned_on_and_says_why() {
        let rig = rig_with(&[Like::Nowhere]);
        let (status, body) = rig.call("PUT", "/nowhere", &rig.shell, Some(json!({ "enabled": true }))).await;
        assert_eq!((status, body["error"]["code"].as_str()), (400, Some("invalid_input")), "{body}");
        assert_eq!(body["error"]["message"], "Nowhere is not available on this computer: Needs macOS");
        assert_eq!(rig.one("nowhere", &rig.shell).await["enabled"], false);
        let (status, body) = rig.call("POST", "/nowhere/pair", &rig.shell, Some(json!({}))).await;
        assert_eq!(status, 400, "{body}");
    }

    #[tokio::test]
    async fn several_credentials_go_in_together_and_a_single_token_still_does() {
        let rig = rig_with(&[Like::TwoTokens]);
        let both = json!({ "appToken": "xapp-SECRET-A", "botToken": "xoxb-SECRET-B" });
        let (status, body) = rig.call("PUT", "/duo", &rig.shell, Some(json!({ "credentials": both, "enabled": true }))).await;
        assert_eq!(status, 200, "{body}");
        assert_eq!((&body["hasToken"], &body["state"], &body["bot"]["handle"]), (&json!(true), &json!("connecting"), &json!("mini_bot")));
        // The adapter is handed both as one text and gets each back by its key.
        let held = rig.more[0].identified.lock().unwrap().last().cloned().unwrap();
        assert_eq!(credential(&held, "appToken").as_deref().map(String::as_str), Some("xapp-SECRET-A"));
        assert_eq!(credential(&held, "botToken").as_deref().map(String::as_str), Some("xoxb-SECRET-B"));

        // A one-field platform takes its token either way.
        for body in [json!({ "token": TOKEN }), json!({ "credentials": { "token": TOKEN } })] {
            let (status, answer) = rig.call("PUT", "/fake", &rig.shell, Some(body)).await;
            assert_eq!((status, &answer["hasToken"]), (200, &json!(true)), "{answer}");
        }
    }

    #[tokio::test]
    async fn no_channels_response_holds_any_field_of_a_credential() {
        let rig = rig_with(&[Like::TwoTokens, Like::Nowhere]);
        let both = json!({ "appToken": "xapp-SECRET-A", "botToken": "xoxb-SECRET-B" });
        // Refused before anything is saved, each for its own reason, none of them repeating what was sent.
        let refused = [
            ("/duo", json!({ "token": "xoxb-SECRET-B" }), "This channel takes several credentials. Send them as credentials."),
            ("/duo", json!({ "credentials": { "appToken": "xapp-SECRET-A" } }), "Bot token is missing."),
            ("/duo", json!({ "credentials": { "appToken": "xapp-SECRET-A", "botToken": "xoxb SECRET B" } }), "Bot token does not look right: 1 to 256 characters, no spaces."),
            ("/duo", json!({ "credentials": { "appToken": "xapp-SECRET-A", "botToken": "" } }), "Bot token does not look right: 1 to 256 characters, no spaces."),
            ("/duo", json!({ "credentials": { "appToken": "xapp-SECRET-A", "botToken": "xoxb-SECRET-B", "xoxb-SECRET-C": "x" } }), "That is not one of this channel's credentials."),
            ("/duo", json!({ "credentials": { "appToken": "xapp-SECRET-A", "botToken": ["xoxb-SECRET-B"] } }), "Every credential must be a string."),
            ("/duo", json!({ "credentials": "xoxb-SECRET-B" }), "credentials must be an object of strings."),
            ("/duo", json!({ "credentials": both, "token": "xoxb-SECRET-B" }), "Send token or credentials, not both."),
            ("/duo", json!({ "credentials": {} }), "App-level token is missing."),
            ("/duo", json!({ "credentials": { "appToken": "xapp-SECRET-A", "botToken": REVOKED }, "enabled": true }), "Duo rejected the credentials. Save new ones in Settings."),
            ("/fake", json!({ "credentials": { "token": TOKEN, "botToken": "xoxb-SECRET-B" } }), "That is not one of this channel's credentials."),
            ("/nowhere", json!({ "credentials": { "token": "xoxb-SECRET-B" } }), "This channel has no credentials to save."),
            ("/nowhere", json!({ "token": "xoxb-SECRET-B" }), "This channel has no credentials to save."),
        ];
        for (path, body, why) in refused {
            let (status, answer) = rig.call("PUT", path, &rig.shell, Some(body)).await;
            assert_eq!((status, answer["error"]["message"].as_str()), (400, Some(why)), "{answer}");
        }
        for id in ["duo", "fake"] {
            assert_eq!(rig.one(id, &rig.shell).await["hasToken"], false, "a refused credential was saved for {id}");
        }
        let (status, _) = rig.call("PUT", "/nope", &rig.shell, Some(json!({ "credentials": both }))).await;
        assert_eq!(status, 404);

        // Saved, then every route once, as the owner and as an app.
        let app = rig.app("dev.test.both", "Both", &[READ_CAPABILITY, SEND_CAPABILITY]);
        let (status, body) = rig.call("PUT", "/duo", &rig.shell, Some(json!({ "credentials": both, "enabled": true }))).await;
        assert_eq!(status, 200, "{body}");
        for token in [&rig.shell, &app] {
            rig.call("GET", "", token, None).await;
            rig.call("POST", "/send", token, Some(json!({ "text": "hello", "channel": "duo" }))).await;
            rig.call("POST", "/duo/pair", token, Some(json!({}))).await;
            rig.call("POST", "/duo/accounts/43/connect", token, Some(json!({}))).await;
            rig.call("DELETE", "/duo/accounts/43", token, None).await;
            rig.call("PUT", "/duo", token, Some(json!({ "enabled": false }))).await;
            rig.call("PUT", "/duo", token, Some(json!({ "credentials": both }))).await;
        }
        rig.call("DELETE", "/duo", &rig.shell, None).await;
        rig.call("GET", "", &rig.shell, None).await;

        let bodies = rig.bodies.lock().unwrap();
        assert!(bodies.len() >= 30, "{}", bodies.len());
        for body in bodies.iter() {
            assert!(!body.contains("SECRET") && !body.contains("AAH-") && !body.contains("revoked"), "a credential came back: {body}");
        }
    }
}
