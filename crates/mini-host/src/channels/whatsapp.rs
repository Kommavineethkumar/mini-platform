//! WhatsApp Business Cloud API (Meta's Graph API): `GET /{phoneNumberId}`, `POST /{phoneNumberId}/messages`
//! (a reply, or a read receipt), `GET /{mediaId}` and the download it points at, and inbound messages by way
//! of a webhook inbox on the portal.
//!
//! WhatsApp delivers inbound messages only by calling a public HTTPS address, and a desktop has none. So the
//! channel keeps one webhook inbox on the portal this Mini is signed in to (docs/PORTAL_API.md § Webhook
//! inboxes): Meta posts to the inbox's address, the portal stores each delivery as it came, and `poll`
//! drains them. The portal holds no secret of WhatsApp's; every delivery's `x-hub-signature-256` is checked
//! here against the app secret before a byte of it is believed.
//!
//! The access token travels only in the `Authorization` header, never in a URL, and only to the Graph API
//! and, for a file, to an `https` address on one of Meta's hosts. Every error built here is made of fixed
//! words, a status and a code; what Meta said is added only with the secrets taken out, and the address of
//! a file never.
use super::adapter::{
    credential, is_media_type, Attachment, AttachmentKind, Batch, file_name, BoxFut, ChannelAdapter, ChannelError, CredentialField, FileOut, Identity,
    Inbound, Sender, Webhook, MAX_RETRY_AFTER,
};
use super::host::Host;
use crate::{
    portal::PortalResponse,
    state::random_token,
};
use base64::Engine;
use mini_contract::MiniResult;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    future::Future,
    pin::Pin,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use zeroize::{Zeroize, Zeroizing};

/// The Graph API version these calls were written against.
const GRAPH: &str = "https://graph.facebook.com/v25.0";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// How long one drain waits at the portal for a delivery. The portal allows 25 000.
const WAIT_MS: u64 = 20_000;
/// `poll` returns by then whatever the portal is doing: under the 30 seconds the bridge asks for.
const POLL_DEADLINE: Duration = Duration::from_secs(28);
/// Deliveries asked for at a time (the portal's most).
const PAGE: usize = 100;
/// The name the inbox record is kept under in the keystore (`Host::keep`).
const KEPT_AS: &str = "whatsapp.inbox";
/// What the portal's list of inboxes calls this one.
const LABEL: &str = "Mini WhatsApp";
/// How long `unavailable` goes on saying that the portal has no public address after an attempt found so.
/// Longer than the bridge's longest retry (60 s), so it holds while the channel is on and still failing, and
/// lapses soon after, so the owner can try again once the portal has an address.
const NO_ADDRESS_FOR: Duration = Duration::from_secs(120);
const MAX_DETAIL_CHARS: usize = 200;
/// The longest caption WhatsApp takes with a file.
const MAX_CAPTION_CHARS: usize = 1024;
/// The largest picture WhatsApp takes as an `image`. A larger one is not sent.
const MAX_IMAGE_OUT_BYTES: u64 = 5 * 1024 * 1024;
/// The largest file WhatsApp takes as a `document`. A larger one is not sent.
const MAX_DOCUMENT_OUT_BYTES: u64 = 100 * 1024 * 1024;
/// The one host the Cloud API gives media addresses on. The access token is sent to no other: not to
/// another of Meta's hosts, and not to a host under this one.
const FILE_HOST: &str = "lookaside.fbsbx.com";
/// Sent with a download: Meta's media hosts have been seen to refuse a request that names no client.
const USER_AGENT: &str = concat!("Mini/", env!("CARGO_PKG_VERSION"));

const NOT_SIGNED_IN: &str = "Sign in to a portal first";
const NO_ADDRESS: &str = "The portal has no public address for WhatsApp to call";
const PORTAL_UNREACHABLE: &str = "could not reach the portal for WhatsApp's webhook inbox";
/// Graph error 131047: a free-form message more than 24 hours after the person last wrote.
const OUTSIDE_WINDOW: &str =
    "WhatsApp only delivers a reply within 24 hours of the person's last message. They have to write again first.";

const FIELDS: &[CredentialField] = &[
    CredentialField {
        key: "accessToken",
        label: "Access token",
        help: "A permanent token of a system user with the whatsapp_business_messaging permission.",
    },
    CredentialField {
        key: "phoneNumberId",
        label: "Phone number ID",
        help: "The number's ID from the app's WhatsApp API setup page, not the phone number itself.",
    },
    CredentialField { key: "appSecret", label: "App secret", help: "From the Meta app's basic settings. Mini uses it only to check that a message came from WhatsApp." },
];

type HomeFut<'a> = Pin<Box<dyn Future<Output = MiniResult<PortalResponse>> + Send + 'a>>;

/// The parts of the host this adapter uses: [`Host`] in Mini, a portal on a local port in tests.
pub(crate) trait Home: Send + Sync {
    /// Ids of the portal accounts this Mini is signed in to. Cheap: no network.
    fn accounts(&self) -> Vec<String>;
    /// One authenticated call to `account`'s portal; `path` is under `/portal/v1`.
    fn portal<'a>(&'a self, account: &'a str, method: &'a str, path: &'a str, body: Option<Value>) -> HomeFut<'a>;
    /// The inbox record as [`keep`](Self::keep) saved it. Blocking.
    fn kept(&self) -> anyhow::Result<Option<Zeroizing<String>>>;
    /// Save the inbox record, or remove it. Blocking.
    fn keep(&self, record: Option<&str>) -> anyhow::Result<()>;
}

impl Home for Host {
    fn accounts(&self) -> Vec<String> {
        Host::accounts(self)
    }
    fn portal<'a>(&'a self, account: &'a str, method: &'a str, path: &'a str, body: Option<Value>) -> HomeFut<'a> {
        Box::pin(Host::portal(self, account, method, path, body))
    }
    fn kept(&self) -> anyhow::Result<Option<Zeroizing<String>>> {
        Host::kept(self, KEPT_AS)
    }
    fn keep(&self, record: Option<&str>) -> anyhow::Result<()> {
        Host::keep(self, KEPT_AS, record)
    }
}

/// The channel's inbox on the portal.
///
/// Kept in the OS keystore beside the credentials, not in settings: the portal tells the address once, the
/// owner has to be shown it again, and the address is itself a credential (whoever knows it can write to the
/// inbox, and with the verify token can register it with a platform). The id and the account are not secret
/// and ride along so the record is one thing that is saved or removed whole.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Inbox {
    /// The portal account it was made with.
    account: String,
    id: String,
    url: String,
    verify_token: String,
}

#[derive(Default)]
struct Held {
    inbox: Option<Inbox>,
    /// The highest delivery of `inbox` known to be acknowledged, so a poll does not acknowledge twice.
    acked: u64,
    /// When the portal last made an inbox with no public address.
    no_address: Option<Instant>,
}

/// The three fields of the credential, out of the packed text the engine hands over.
struct Creds {
    access_token: Zeroizing<String>,
    phone_number_id: Zeroizing<String>,
    app_secret: Zeroizing<String>,
}

impl Creds {
    /// `Unauthorized` when a field is missing: the owner has to save the credentials again.
    fn read(token: &str) -> Result<Self, ChannelError> {
        let field = |key| credential(token, key).filter(|value| !value.is_empty()).ok_or(ChannelError::Unauthorized);
        Ok(Self { access_token: field("accessToken")?, phone_number_id: field("phoneNumberId")?, app_secret: field("appSecret")? })
    }

    /// `text` with the secrets taken out, for an error that repeats something a server said.
    fn redact(&self, text: &str) -> String {
        text.replace(self.access_token.as_str(), "[token]").replace(self.app_secret.as_str(), "[secret]")
    }
}

pub struct WhatsApp {
    /// `None` only if the HTTP client could not be built; every Graph call then fails as `Transient`.
    http: Option<reqwest::Client>,
    graph: String,
    /// One more origin (`http://127.0.0.1:<port>`) a file may be downloaded from (tests). Otherwise only
    /// [`FILE_HOST`], over `https`.
    files_at: Option<String>,
    home: Arc<dyn Home>,
    held: Arc<Mutex<Held>>,
    /// One making or dropping of the inbox at a time: `identify` runs from Settings while the poll loop runs.
    /// Owned by the task that makes one ([`make`]), so a caller that goes away does not give the turn up early.
    making: Arc<tokio::sync::Mutex<()>>,
    /// Deliveries dropped because they could not be believed, since the host started.
    dropped: AtomicU64,
    wait_ms: u64,
    deadline: Duration,
}

/// The five things asked of the Graph API.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Ask {
    /// `GET /{phoneNumberId}`
    Number,
    /// `POST /{phoneNumberId}/messages`, with a message
    Send,
    /// `POST /{phoneNumberId}/messages`, with a read receipt
    Read,
    /// `GET /{mediaId}`
    Media,
    /// `POST /{phoneNumberId}/media`, with a file
    Upload,
}

impl Ask {
    fn name(self) -> &'static str {
        match self {
            Ask::Number => "phone number lookup",
            Ask::Send => "send",
            Ask::Read => "mark as read",
            Ask::Media => "file lookup",
            Ask::Upload => "file upload",
        }
    }
}

fn transient(message: impl Into<String>) -> ChannelError {
    ChannelError::Transient(message.into())
}

/// What a portal answer other than success means.
fn refused(what: &str, answer: &PortalResponse) -> ChannelError {
    if answer.status == 429 {
        return ChannelError::RateLimited { retry_after: Duration::from_millis(answer.backoff_ms()).min(MAX_RETRY_AFTER) };
    }
    transient(format!("the portal would not {what} (HTTP {})", answer.status))
}

impl WhatsApp {
    pub fn new(host: Arc<Host>) -> Self {
        Self::with(GRAPH, host, WAIT_MS, POLL_DEADLINE)
    }

    /// The adapter against another Graph server and another home, with other waits (tests).
    ///
    /// Reads the inbox record, so Settings can show the address before the channel is next turned on. The
    /// keystore is read only when a record was saved.
    pub(crate) fn with(graph: &str, home: Arc<dyn Home>, wait_ms: u64, deadline: Duration) -> Self {
        let http = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(REQUEST_TIMEOUT).build().ok();
        let inbox = match home.kept() {
            Ok(Some(record)) => serde_json::from_str::<Inbox>(&record).ok(),
            Ok(None) => None,
            Err(_) => {
                tracing::warn!(channel = "whatsapp", "could not read the saved webhook inbox; a new one is made when the channel is turned on");
                None
            }
        };
        Self {
            http,
            graph: graph.trim_end_matches('/').to_owned(),
            files_at: None,
            home,
            held: Arc::new(Mutex::new(Held { inbox, ..Held::default() })),
            making: Arc::default(),
            dropped: AtomicU64::new(0),
            wait_ms,
            deadline,
        }
    }

    /// One Graph call on the phone number; `body` is what a [`Ask::Send`] or [`Ask::Read`] posts.
    async fn graph(&self, creds: &Creds, ask: Ask, body: Option<Value>) -> Result<Value, ChannelError> {
        self.graph_on(creds, ask, &creds.phone_number_id, body).await
    }

    /// One Graph call on `object`: the phone number, or for [`Ask::Media`] a media id.
    async fn graph_on(&self, creds: &Creds, ask: Ask, object: &str, body: Option<Value>) -> Result<Value, ChannelError> {
        let http = self.http.as_ref().ok_or_else(|| transient("HTTP client unavailable"))?;
        let url = self.address(ask, object)?;
        let request = match body {
            Some(body) => http.post(url).json(&body),
            None if ask == Ask::Number => http.get(url).query(&[("fields", "display_phone_number,verified_name")]),
            None => http.get(url),
        };
        self.answered(creds, ask, request).await
    }

    /// Where `ask` is asked of `object`.
    fn address(&self, ask: Ask, object: &str) -> Result<reqwest::Url, ChannelError> {
        let mut url = reqwest::Url::parse(&self.graph).map_err(|_| transient("bad Graph base URL"))?;
        {
            // Pushed as path segments so an id with `/`, `?` or `#` in it cannot reshape the URL.
            let mut segments = url.path_segments_mut().map_err(|()| transient("bad Graph base URL"))?;
            let under = match ask {
                Ask::Send | Ask::Read => Some("messages"),
                Ask::Upload => Some("media"),
                Ask::Number | Ask::Media => None,
            };
            segments.pop_if_empty().push(object).extend(under);
        }
        Ok(url)
    }

    /// Send `request` with the access token as a header, and return what the Graph API answers to `ask`.
    async fn answered(&self, creds: &Creds, ask: Ask, request: reqwest::RequestBuilder) -> Result<Value, ChannelError> {
        let what = ask.name();
        let failed = |error: reqwest::Error| transient(creds.redact(&format!("WhatsApp {what} request failed: {}", error.without_url())));
        let response = request.bearer_auth(creds.access_token.as_str()).send().await.map_err(failed)?;
        let status = response.status().as_u16();
        let retry_after = response.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok());
        let bytes = response.bytes().await.map_err(failed)?;
        let reply: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        if (200..300).contains(&status) && reply.get("error").is_none() {
            return Ok(reply);
        }
        Err(refusal(ask, status, retry_after, &reply, creds))
    }

    /// Upload `file` as `mime` to the phone number's media, and return the id WhatsApp gives it.
    async fn upload(&self, creds: &Creds, file: &FileOut<'_>, mime: &str) -> Result<String, ChannelError> {
        let http = self.http.as_ref().ok_or_else(|| transient("HTTP client unavailable"))?;
        let url = self.address(Ask::Upload, &creds.phone_number_id)?;
        let (boundary, body) = media_form(file, mime);
        let request = http.post(url).header(reqwest::header::CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}")).body(body);
        let reply = self.answered(creds, Ask::Upload, request).await?;
        // The id goes into the message that follows; one that is not plain is not one of WhatsApp's.
        reply["id"].as_str().filter(|id| plain(id)).map(str::to_owned).ok_or_else(|| transient("WhatsApp file upload returned an unexpected result"))
    }

    /// Download `url`, which [`file_url`] has passed, refusing a body longer than `max_bytes`: on its
    /// declared length before any of it is read, and again as it is read.
    ///
    /// The access token goes in the `Authorization` header. A redirect is not followed, so the token goes
    /// nowhere but to the host `file_url` passed, and no error here repeats the address or anything the
    /// server answered.
    async fn download(&self, creds: &Creds, url: reqwest::Url, max_bytes: u64) -> Result<Vec<u8>, ChannelError> {
        let http = self.http.as_ref().ok_or_else(|| transient("HTTP client unavailable"))?;
        let failed = |error: reqwest::Error| transient(creds.redact(&format!("WhatsApp file download failed: {}", error.without_url())));
        let request = http.get(url).bearer_auth(creds.access_token.as_str()).header(reqwest::header::USER_AGENT, USER_AGENT);
        let mut response = request.send().await.map_err(failed)?;
        let status = response.status();
        if !status.is_success() {
            return Err(transient(format!("WhatsApp file download failed (HTTP {})", status.as_u16())));
        }
        if response.content_length().is_some_and(|length| length > max_bytes) {
            return Err(too_large(max_bytes));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(failed)? {
            if (bytes.len() as u64).saturating_add(chunk.len() as u64) > max_bytes {
                return Err(too_large(max_bytes));
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }

    /// The channel's inbox: the one saved, or a new one when there is none or its account signed out.
    async fn inbox(&self) -> Result<Inbox, ChannelError> {
        let making = self.making.clone().lock_owned().await;
        let accounts = self.home.accounts();
        let Some(account) = accounts.first().cloned() else {
            return Err(transient(NOT_SIGNED_IN));
        };
        let held = super::lock(&self.held).inbox.clone();
        if let Some(inbox) = held {
            if accounts.contains(&inbox.account) {
                return Ok(inbox);
            }
            // Its account is signed out: nothing can drain or delete it from here any more.
            self.lose(&inbox.id).await;
        }
        // Making an inbox and recording it are one step, run to its end whether or not the caller waits: the
        // portal tells an inbox's address once, so one made by a call that was then dropped would be left
        // there with nothing able to read or delete it.
        let (home, held) = (self.home.clone(), self.held.clone());
        tokio::spawn(async move {
            let _making = making;
            make(home, held, account).await
        })
        .await
        .unwrap_or_else(|_| Err(transient("the WhatsApp webhook inbox was not made")))
    }

    /// Stop holding inbox `id`, here and in the keystore. The inbox on the portal is not touched.
    async fn lose(&self, id: &str) {
        {
            let mut held = super::lock(&self.held);
            if held.inbox.as_ref().is_some_and(|inbox| inbox.id == id) {
                (held.inbox, held.acked) = (None, 0);
            }
        }
        let home = self.home.clone();
        if !tokio::task::spawn_blocking(move || home.keep(None)).await.is_ok_and(|removed| removed.is_ok()) {
            tracing::warn!(channel = "whatsapp", "could not remove a webhook inbox record from the platform credential store");
        }
    }

    /// The portal says the inbox does not exist (deleted there, or the portal was rebuilt): drop it, so the
    /// next call makes another. The owner has to give Meta the new address, which Settings then shows.
    async fn gone(&self, inbox: &Inbox) -> ChannelError {
        let _making = self.making.lock().await;
        self.lose(&inbox.id).await;
        tracing::warn!(channel = "whatsapp", "the portal no longer has this channel's webhook inbox; a new one will be made");
        transient("the portal no longer has WhatsApp's webhook inbox; a new one is being made, and Meta needs its address")
    }

    /// Tell the portal that everything up to `seq` is dealt with.
    async fn acknowledge(&self, inbox: &Inbox, seq: u64) -> Result<(), ChannelError> {
        let path = format!("/me/webhook-inboxes/{}/ack", inbox.id);
        let answer = self.home.portal(&inbox.account, "POST", &path, Some(json!({ "upTo": seq }))).await.map_err(|_| transient(PORTAL_UNREACHABLE))?;
        if answer.status == 404 {
            return Err(self.gone(inbox).await);
        }
        // `400`: the cursor is past what this inbox ever held. Nothing to acknowledge, and nothing to retry.
        if !answer.ok() && answer.status != 400 {
            return Err(refused("take the acknowledgement", &answer));
        }
        let mut held = super::lock(&self.held);
        if held.inbox.as_ref().is_some_and(|current| current.id == inbox.id) {
            held.acked = held.acked.max(seq);
        }
        Ok(())
    }

    /// Acknowledge what the engine has saved, then read what is waiting.
    ///
    /// Reading removes nothing from the inbox; only an acknowledgement does. A delivery is acknowledged when
    /// its `seq` comes back as the `cursor` of a later `poll`, and not when it is read: the bridge hands the
    /// cursor back only after it has dealt with the batch and saved the cursor to disk, so that is the proof
    /// the messages are safe here. A host that stops between reading and saving is sent the same deliveries
    /// again (the bridge drops the ids it has seen); acknowledging at read time would lose them instead.
    async fn drain(&self, creds: &Creds, cursor: Option<&str>) -> Result<Batch, ChannelError> {
        let inbox = self.inbox().await?;
        if let Some(seq) = cursor.and_then(|cursor| seq_of(cursor, &inbox.id)) {
            let acked = super::lock(&self.held).acked;
            if seq > acked {
                self.acknowledge(&inbox, seq).await?;
            }
        }
        let path = format!("/me/webhook-inboxes/{}/deliveries?waitMs={}&limit={PAGE}", inbox.id, self.wait_ms);
        let answer = self.home.portal(&inbox.account, "GET", &path, None).await.map_err(|_| transient(PORTAL_UNREACHABLE))?;
        if answer.status == 404 {
            return Err(self.gone(&inbox).await);
        }
        if !answer.ok() {
            return Err(refused("hand over WhatsApp's deliveries", &answer));
        }
        let answer = answer.json();
        let taken = take(answer["deliveries"].as_array().map_or(&[], Vec::as_slice), creds);
        if taken.dropped > 0 {
            let total = self.dropped.fetch_add(taken.dropped, Ordering::Relaxed) + taken.dropped;
            // Counts only: a delivery that cannot be believed is not repeated anywhere, a log included.
            tracing::warn!(channel = "whatsapp", dropped = taken.dropped, total, "dropped webhook deliveries that failed verification");
        }
        Ok(Batch { messages: taken.messages, cursor: taken.last.map(|seq| format!("{}:{seq}", inbox.id)) })
    }
}

/// An id safe to put in a portal path.
/// Make the channel's inbox on `account`'s portal, record it in the keystore and hold it. Called with no
/// usable record of one, as a task of its own (see [`WhatsApp::inbox`]).
async fn make(home: Arc<dyn Home>, held: Arc<Mutex<Held>>, account: String) -> Result<Inbox, ChannelError> {
    // An inbox with this channel's label and no record here is one whose making was cut short (the host
    // stopped between the portal's answer and the save) or whose record was lost. Its address was told once,
    // so it cannot be taken up again: it is deleted, or each one left would count against the account's few.
    let listed = home.portal(&account, "GET", "/me/webhook-inboxes", None).await.map_err(|_| transient(PORTAL_UNREACHABLE))?;
    if !listed.ok() {
        return Err(refused("list webhook inboxes", &listed));
    }
    let listed = listed.json();
    for inbox in listed["inboxes"].as_array().into_iter().flatten().filter(|inbox| inbox["label"] == LABEL) {
        if let Some(id) = inbox["id"].as_str().filter(|id| plain(id)) {
            let _ = home.portal(&account, "DELETE", &format!("/me/webhook-inboxes/{id}"), None).await;
        }
    }
    // Made here, never chosen by the owner: it only has to be unguessable and the same in both places.
    let verify_token = random_token("whv");
    let body = json!({ "verifyToken": verify_token, "label": LABEL });
    let made = home.portal(&account, "POST", "/me/webhook-inboxes", Some(body)).await.map_err(|_| transient(PORTAL_UNREACHABLE))?;
    if made.status == 409 {
        return Err(transient("the portal account has as many webhook inboxes as it may have; delete one it no longer needs"));
    }
    if !made.ok() {
        return Err(refused("make a webhook inbox", &made));
    }
    let made = made.json();
    let Some(id) = made["inbox"]["id"].as_str().filter(|id| plain(id)) else {
        return Err(transient("the portal's answer about the new webhook inbox was not understood"));
    };
    let discard = || async {
        let _ = home.portal(&account, "DELETE", &format!("/me/webhook-inboxes/{id}"), None).await;
    };
    let Some(url) = made["url"].as_str().filter(|url| callable(url)) else {
        // The portal has no public address, or not one WhatsApp can be given, so nothing can reach this
        // inbox: it is not left behind, and is not made again until some time has passed.
        discard().await;
        super::lock(&held).no_address = Some(Instant::now());
        return Err(transient(NO_ADDRESS));
    };
    let inbox = Inbox { account: account.clone(), id: id.to_owned(), url: url.to_owned(), verify_token };
    let record = serde_json::to_string(&inbox).map(Zeroizing::new);
    let saved = match record {
        Ok(record) => {
            let home = home.clone();
            tokio::task::spawn_blocking(move || home.keep(Some(&record))).await.is_ok_and(|kept| kept.is_ok())
        }
        Err(_) => false,
    };
    if !saved {
        // The address is told once: an inbox whose address is lost is of no use to anyone.
        discard().await;
        return Err(transient("could not save the WhatsApp webhook address in the platform credential store"));
    }
    *super::lock(&held) = Held { inbox: Some(inbox.clone()), acked: 0, no_address: None };
    Ok(inbox)
}

/// The longest inbox address kept: the portal's own address and a 43-character key fit many times over.
const URL_MAX: usize = 2048;

/// Whether `url` is an address to keep and show: the owner pastes it into Meta's settings, and Meta calls
/// only `https`. `http` is taken for this computer alone (a portal run locally, as the tests do).
fn callable(url: &str) -> bool {
    if url.len() > URL_MAX || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return false;
    }
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    match parsed.scheme() {
        "https" => true,
        "http" => host == "localhost" || host.trim_matches(['[', ']']).parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback()),
        _ => false,
    }
}

/// The address to download a file from, if `url` is one Meta serves media at: `https`, [`FILE_HOST`], the
/// default port, and no user or password. `also` is one more origin allowed (tests).
fn file_url(url: &str, also: Option<&str>) -> Option<reqwest::Url> {
    if url.len() > URL_MAX {
        return None;
    }
    let url = reqwest::Url::parse(url).ok()?;
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let metas = url.scheme() == "https" && url.port().is_none() && url.host_str() == Some(FILE_HOST);
    (metas || also.is_some_and(|origin| url.origin().ascii_serialization() == origin)).then_some(url)
}

/// The type a file is uploaded as. WhatsApp takes a short list of types, and of text only `text/plain`:
/// text of any other kind (Markdown, CSV) is uploaded as that, which it also is, and keeps its own name.
/// A type that is not a bare `type/subtype` becomes `application/octet-stream`. Whether WhatsApp takes the
/// type is for WhatsApp to say.
fn media_type(mime: &str) -> &str {
    if !is_media_type(mime) {
        "application/octet-stream"
    } else if mime.get(..5).is_some_and(|kind| kind.eq_ignore_ascii_case("text/")) {
        "text/plain"
    } else {
        mime
    }
}

/// The `multipart/form-data` body that uploads `file` as `mime`, which [`media_type`] chose, and its boundary.
///
/// The name came out of a run and goes through [`file_name`], so it cannot end its line and start a header
/// or a part of its own.
fn media_form(file: &FileOut<'_>, mime: &str) -> (String, Vec<u8>) {
    let random: [u8; 16] = rand::random();
    let boundary = random.iter().fold(String::from("mini-"), |mut boundary, byte| {
        boundary.push_str(&format!("{byte:02x}"));
        boundary
    });
    let name = file_name(file.name);
    let mut body = Vec::with_capacity(file.bytes.len() + 512);
    for (field, value) in [("messaging_product", "whatsapp"), ("type", mime)] {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"\r\n\r\n{value}\r\n").as_bytes());
    }
    body.extend_from_slice(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: {mime}\r\n\r\n").as_bytes(),
    );
    body.extend_from_slice(file.bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (boundary, body)
}

fn too_large(max_bytes: u64) -> ChannelError {
    transient(format!("the WhatsApp file is larger than {max_bytes} bytes"))
}

fn plain(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// The delivery number in `cursor`, when the cursor is one of inbox `id`. A cursor is `<inbox id>:<seq>`, so
/// one left from an inbox that was since replaced acknowledges nothing in its successor.
fn seq_of(cursor: &str, id: &str) -> Option<u64> {
    let (inbox, seq) = cursor.rsplit_once(':')?;
    if inbox != id {
        return None;
    }
    seq.parse().ok()
}

/// HMAC-SHA256 (RFC 2104) over `sha2`, which is all of it this crate has. Checked against RFC 4231 below.
fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    let mut block = [0u8; 64];
    if key.len() > block.len() {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let (mut inner_pad, mut outer_pad) = (block.map(|byte| byte ^ 0x36), block.map(|byte| byte ^ 0x5c));
    let inner = Sha256::new().chain_update(inner_pad).chain_update(message).finalize();
    let mac = Sha256::new().chain_update(outer_pad).chain_update(inner).finalize().into();
    block.zeroize();
    inner_pad.zeroize();
    outer_pad.zeroize();
    mac
}

/// Whether two byte strings are equal, in time that depends on their length only.
fn same(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    std::hint::black_box(a.iter().zip(b).fold(0u8, |diff, (x, y)| diff | (x ^ y))) == 0
}

/// Whether `header` is `sha256=` and the hex HMAC-SHA256 of `body` under the app secret, as Meta signs.
fn signed(app_secret: &[u8], body: &[u8], header: &str) -> bool {
    let Some(theirs) = header.strip_prefix("sha256=").and_then(|hex| hex::decode(hex).ok()) else {
        return false;
    };
    same(&theirs, &hmac_sha256(app_secret, body))
}

struct Taken {
    messages: Vec<Inbound>,
    /// The highest delivery read, believed or not.
    last: Option<u64>,
    dropped: u64,
}

/// The messages in a page of deliveries. A delivery with no signature, a wrong one, or a body that is not
/// JSON is counted and passed over, and still moves `last` on: it is acknowledged with the rest, so it
/// cannot hold up the queue behind it.
fn take(deliveries: &[Value], creds: &Creds) -> Taken {
    let mut taken = Taken { messages: Vec::new(), last: None, dropped: 0 };
    for delivery in deliveries {
        let Some(seq) = delivery["seq"].as_u64() else {
            continue;
        };
        taken.last = taken.last.max(Some(seq));
        match payload(delivery, creds.app_secret.as_bytes()) {
            Some(payload) => taken.messages.extend(inbound(&payload, &creds.phone_number_id)),
            None => taken.dropped += 1,
        }
    }
    taken
}

/// The delivery's body as JSON, once its signature over the raw bytes has been checked.
fn payload(delivery: &Value, app_secret: &[u8]) -> Option<Value> {
    let body = base64::engine::general_purpose::STANDARD.decode(delivery["bodyBase64"].as_str()?).ok()?;
    if !signed(app_secret, &body, delivery["headers"]["x-hub-signature-256"].as_str()?) {
        return None;
    }
    serde_json::from_slice(&body).ok()
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

/// The text and media messages to `phone_number_id` in one webhook payload. Statuses, other kinds of
/// message and other numbers of the same app are passed over.
fn inbound(payload: &Value, phone_number_id: &str) -> Vec<Inbound> {
    let mut messages = Vec::new();
    for change in list(&payload["entry"]).iter().flat_map(|entry| list(&entry["changes"])) {
        let value = &change["value"];
        if change["field"] != "messages" || value["metadata"]["phone_number_id"].as_str() != Some(phone_number_id) {
            continue;
        }
        for message in list(&value["messages"]) {
            let (Some(id), Some(from), Some(kind)) = (message["id"].as_str(), message["from"].as_str(), message["type"].as_str()) else {
                continue;
            };
            if id.is_empty() || from.is_empty() {
                continue;
            }
            // A text message is its body. A media message is one file, whose caption (if it has one) is the text.
            let (text, attachments) = if kind == "text" {
                let Some(body) = message["text"]["body"].as_str() else {
                    continue;
                };
                (body, Vec::new())
            } else {
                let Some(file) = media(kind, &message[kind]) else {
                    continue;
                };
                (message[kind]["caption"].as_str().unwrap_or_default(), vec![file])
            };
            let name = list(&value["contacts"]).iter().find(|contact| contact["wa_id"] == from).and_then(|contact| contact["profile"]["name"].as_str());
            let seconds = message["timestamp"].as_str().and_then(|at| at.parse::<i64>().ok()).or_else(|| message["timestamp"].as_i64());
            messages.push(Inbound {
                message_id: id.to_owned(),
                chat_id: from.to_owned(),
                // The Cloud API is one person to one business number. A message that names a group is not that.
                private: message.get("group_id").is_none_or(Value::is_null),
                sender: Sender { id: from.to_owned(), name: name.filter(|name| !name.is_empty()).map(str::to_owned), ..Sender::default() },
                text: text.to_owned(),
                sent_at_ms: seconds.and_then(|seconds| seconds.checked_mul(1000)),
                attachments,
            });
        }
    }
    messages
}

/// The file of a media message of `kind` (`image`, `audio`, `video`, `document`, `sticker`), or `None` for
/// any other kind of message and for a file without an id that can be asked for.
///
/// What is kept is the media id, never the address beside it: `GET /{media id}` with the access token
/// gives a short-lived address, which is fetched with the same token in the `Authorization` header. The
/// webhook does not say how large the file is; that lookup does (`file_size`).
fn media(kind: &str, file: &Value) -> Option<Attachment> {
    let kind = match kind {
        "image" | "sticker" => AttachmentKind::Image,
        "audio" => AttachmentKind::Audio,
        "video" => AttachmentKind::Video,
        "document" => AttachmentKind::File,
        _ => return None,
    };
    let text = |key: &str| file[key].as_str().filter(|value| !value.is_empty()).map(str::to_owned);
    Some(Attachment { kind, name: text("filename"), mime: text("mime_type"), size: None, id: text("id").filter(|id| plain(id))? })
}

/// How long to leave WhatsApp alone after rate-limit error `code`, when it does not say.
fn rate_wait(code: i64) -> Option<Duration> {
    Some(Duration::from_secs(match code {
        // Throughput: too many messages a second from this number. Seconds are enough.
        130429 => 5,
        // Too many messages to this one person in a short time.
        131056 => 30,
        // The app's or the business account's hourly call budget.
        4 | 80007 => 60,
        // Sending is restricted because messages were reported as spam: as long as the bridge will wait.
        131048 => return Some(MAX_RETRY_AFTER),
        _ => return None,
    }))
}

/// What a Graph answer that is not a success means.
fn refusal(ask: Ask, status: u16, retry_after: Option<u64>, reply: &Value, creds: &Creds) -> ChannelError {
    let error = &reply["error"];
    let code = error["code"].as_i64().unwrap_or(0);
    // 190 is OAuth's "this access token is no good": expired, revoked or malformed. 100 on the lookup is
    // "no such object, or none this token may see": a wrong phone number ID. The owner mends either by
    // saving the credentials again.
    if status == 401 || code == 190 || (ask == Ask::Number && code == 100) {
        return ChannelError::Unauthorized;
    }
    let wait = rate_wait(code).or((status == 429).then_some(Duration::from_secs(30)));
    if let Some(wait) = wait {
        return ChannelError::RateLimited { retry_after: retry_after.map_or(wait, Duration::from_secs).min(MAX_RETRY_AFTER) };
    }
    if code == 131047 {
        return transient(OUTSIDE_WINDOW);
    }
    let said: String = error["message"].as_str().unwrap_or_default().chars().take(MAX_DETAIL_CHARS).collect();
    let detail = if said.is_empty() { "unexpected response" } else { said.as_str() };
    transient(creds.redact(&format!("WhatsApp {} failed (HTTP {status}, code {code}): {detail}", ask.name())))
}

impl ChannelAdapter for WhatsApp {
    fn id(&self) -> &'static str {
        "whatsapp"
    }

    fn name(&self) -> &'static str {
        "WhatsApp"
    }

    /// WhatsApp's limit is 4096 characters of text body. `text::chunks` counts UTF-16 code units, which are
    /// never fewer than characters, so a chunk is within the limit whichever of the two WhatsApp counts.
    fn max_text(&self) -> usize {
        4096
    }

    fn credentials(&self) -> &'static [CredentialField] {
        FIELDS
    }

    /// What is known without asking anyone: whether this Mini is signed in to a portal, and whether the last
    /// attempt to make an inbox (within [`NO_ADDRESS_FOR`]) found the portal without a public address.
    /// Whether the portal has one now is only learned by `identify`, which makes the inbox.
    fn unavailable(&self) -> Option<String> {
        if self.home.accounts().is_empty() {
            return Some(NOT_SIGNED_IN.to_owned());
        }
        let lately = super::lock(&self.held).no_address.is_some_and(|at| at.elapsed() < NO_ADDRESS_FOR);
        lately.then(|| NO_ADDRESS.to_owned())
    }

    fn setup_help(&self) -> &'static str {
        "In Meta for Developers, make a business app with the WhatsApp product and add your number.\n\
         Save the access token, the phone number ID and the app secret here, then turn WhatsApp on.\n\
         In the app's WhatsApp configuration, paste the callback URL and verify token shown here, and subscribe to the messages webhook field.\n\
         WhatsApp lets Mini answer only within 24 hours of your last message."
    }

    fn account_label(&self) -> String {
        "WhatsApp number".to_owned()
    }

    fn identify<'a>(&'a self, token: &'a str) -> BoxFut<'a, Identity> {
        Box::pin(async move {
            let creds = Creds::read(token)?;
            let number = self.graph(&creds, Ask::Number, None).await?;
            let named = [number["verified_name"].as_str(), number["display_phone_number"].as_str()];
            let handle = named.into_iter().flatten().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" ");
            // The credentials are good, so the channel is being set up: it needs its inbox from here on.
            self.inbox().await?;
            Ok(Identity { handle: if handle.is_empty() { creds.phone_number_id.to_string() } else { handle } })
        })
    }

    fn poll<'a>(&'a self, token: &'a str, cursor: Option<&'a str>) -> BoxFut<'a, Batch> {
        Box::pin(async move {
            let creds = Creds::read(token)?;
            // Nothing is taken out of the inbox by reading, so giving up here loses nothing.
            match tokio::time::timeout(self.deadline, self.drain(&creds, cursor)).await {
                Ok(drained) => drained,
                Err(_) => Ok(Batch::default()),
            }
        })
    }

    fn send<'a>(&'a self, token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let creds = Creds::read(token)?;
            let body = json!({
                "messaging_product": "whatsapp",
                "to": chat_id,
                "type": "text",
                "text": { "body": text, "preview_url": false },
            });
            self.graph(&creds, Ask::Send, Some(body)).await.map(drop)
        })
    }

    fn sends_files(&self) -> bool {
        true
    }

    /// Two calls: the file is uploaded to the phone number's media, then sent by the id that gives it, as an
    /// `image` when it is a picture WhatsApp shows and as a `document` under its name otherwise. Like any
    /// message it is delivered only within 24 hours of the person's last one.
    fn send_file<'a>(&'a self, token: &'a str, chat_id: &'a str, file: FileOut<'a>) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let creds = Creds::read(token)?;
            let mime = media_type(file.mime);
            let kind = if matches!(mime, "image/jpeg" | "image/png" | "image/webp") { "image" } else { "document" };
            // Refused here, before the upload: WhatsApp would take the bytes and then refuse the message.
            let max_bytes = if kind == "image" { MAX_IMAGE_OUT_BYTES } else { MAX_DOCUMENT_OUT_BYTES };
            if file.bytes.len() as u64 > max_bytes {
                return Err(too_large(max_bytes));
            }
            let id = self.upload(&creds, &file, mime).await?;
            let mut media = json!({ "id": id });
            if kind == "document" {
                media["filename"] = json!(file_name(file.name));
            }
            if let Some(caption) = file.caption.filter(|caption| !caption.is_empty()) {
                media["caption"] = json!(caption.chars().take(MAX_CAPTION_CHARS).collect::<String>());
            }
            let mut body = json!({ "messaging_product": "whatsapp", "to": chat_id, "type": kind });
            body[kind] = media;
            self.graph(&creds, Ask::Send, Some(body)).await.map(drop)
        })
    }

    /// A read receipt: the sender's two ticks turn blue. WhatsApp also marks as read everything earlier in
    /// the conversation.
    fn received<'a>(&'a self, token: &'a str, _chat_id: &'a str, message_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let creds = Creds::read(token)?;
            if message_id.is_empty() {
                return Err(transient("not a WhatsApp message id"));
            }
            let body = json!({ "messaging_product": "whatsapp", "status": "read", "message_id": message_id });
            self.graph(&creds, Ask::Read, Some(body)).await.map(drop)
        })
    }

    /// `GET /{media id}` for a short-lived address and the size, then the file from that address, with the
    /// access token. The webhook says nothing of the size, so `max_bytes` is checked against what the
    /// lookup declares and again as the bytes arrive.
    fn fetch<'a>(&'a self, token: &'a str, attachment: &'a Attachment, max_bytes: u64) -> BoxFut<'a, Vec<u8>> {
        Box::pin(async move {
            if attachment.size.is_some_and(|size| size > max_bytes) {
                return Err(too_large(max_bytes));
            }
            let creds = Creds::read(token)?;
            if !plain(&attachment.id) {
                return Err(transient("not a WhatsApp media id"));
            }
            let found = self.graph_on(&creds, Ask::Media, &attachment.id, None).await?;
            // A number, or the number as text.
            let size = &found["file_size"];
            let size = size.as_u64().or_else(|| size.as_str()?.trim().parse().ok());
            if size.is_some_and(|size| size > max_bytes) {
                return Err(too_large(max_bytes));
            }
            let url = found["url"]
                .as_str()
                .and_then(|url| file_url(url, self.files_at.as_deref()))
                .ok_or_else(|| transient("WhatsApp gave an unusable address for the file"))?;
            self.download(&creds, url, max_bytes).await
        })
    }

    /// Nothing: WhatsApp shows "typing" only as part of marking one inbound message read, by that message's
    /// id, and the trait hands over the chat, not the message.
    fn typing<'a>(&'a self, _token: &'a str, _chat_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async { Ok(()) })
    }

    fn webhook(&self) -> Option<Webhook> {
        let held = super::lock(&self.held);
        held.inbox.as_ref().map(|inbox| Webhook { url: inbox.url.clone(), verify_token: inbox.verify_token.clone() })
    }

    /// Delete the inbox on the portal, then the record of it. If the portal cannot be reached the record
    /// stays, so forgetting again can finish; if the inbox is already gone, or its account is signed out and
    /// nothing can be done about it from here, the record goes.
    fn forget(&self) -> BoxFut<'_, ()> {
        Box::pin(async move {
            let _making = self.making.lock().await;
            super::lock(&self.held).no_address = None;
            let Some(inbox) = super::lock(&self.held).inbox.clone() else {
                return Ok(());
            };
            if self.home.accounts().contains(&inbox.account) {
                let path = format!("/me/webhook-inboxes/{}", inbox.id);
                let answer = self.home.portal(&inbox.account, "DELETE", &path, None).await.map_err(|_| transient(PORTAL_UNREACHABLE))?;
                if !answer.ok() && answer.status != 404 {
                    return Err(refused("delete WhatsApp's webhook inbox", &answer));
                }
            }
            self.lose(&inbox.id).await;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::Channels;
    use super::*;
    use axum::{
        body::{Body, Bytes},
        extract::State,
        http::{HeaderMap, Method, StatusCode, Uri},
        response::{IntoResponse, Response},
        Json, Router,
    };
    use mini_seal::osstore::MemoryKeyStore;
    use std::{
        collections::HashMap,
        sync::atomic::AtomicBool,
    };

    const ACCESS: &str = "EAAG-access-token-secret-value";
    const APP_SECRET: &str = "app-secret-9f8e7d6c5b4a";
    const PHONE: &str = "106540352242922";
    /// The portal's `--public-url` in these tests; deliveries are posted to its real port.
    const PUBLIC: &str = "https://portal.example";
    const NEVER: Duration = Duration::from_secs(20);

    fn creds() -> String {
        json!({ "accessToken": ACCESS, "phoneNumberId": PHONE, "appSecret": APP_SECRET }).to_string()
    }

    // ---------------------------------------------------------------- a stand-in Graph API

    struct Call {
        method: String,
        path: String,
        query: String,
        authorization: String,
        body: Value,
        /// The `Content-Type`, and the body as it was sent.
        kind: String,
        raw: Vec<u8>,
    }

    type Reply = (u16, Value, Option<&'static str>);

    /// What `GET /media/...` answers.
    #[derive(Clone, Default)]
    enum Download {
        #[default]
        Missing,
        /// The bytes, with their length declared.
        Whole(Vec<u8>),
        /// No length declared, and no end: the same chunk for as long as anyone reads.
        Endless,
        /// A failure whose body repeats the address and the `Authorization` header it was asked with.
        Failing,
        /// A redirect to this address.
        Elsewhere(String),
    }

    #[derive(Clone, Default)]
    struct Graph {
        replies: Arc<Mutex<HashMap<String, Reply>>>,
        calls: Arc<Mutex<Vec<Call>>>,
        download: Arc<Mutex<Download>>,
    }

    impl Graph {
        /// Answer `route` (`"GET /<id>"`, `"POST /<id>/messages"`) with `status` and `body` from now on.
        fn reply(&self, route: &str, status: u16, body: Value) {
            self.replies.lock().unwrap().insert(route.to_owned(), (status, body, None));
        }

        fn reply_after(&self, route: &str, status: u16, body: Value, retry_after: &'static str) {
            self.replies.lock().unwrap().insert(route.to_owned(), (status, body, Some(retry_after)));
        }

        fn calls(&self) -> usize {
            self.calls.lock().unwrap().len()
        }

        async fn handle(State(graph): State<Graph>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Response {
            let route = format!("{method} {}", uri.path());
            graph.calls.lock().unwrap().push(Call {
                method: method.to_string(),
                path: uri.path().to_owned(),
                query: uri.query().unwrap_or_default().to_owned(),
                authorization: headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned(),
                body: serde_json::from_slice(&body).unwrap_or(Value::Null),
                kind: headers.get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned(),
                raw: body.to_vec(),
            });
            if uri.path().starts_with("/media/") {
                let answer = graph.download.lock().unwrap().clone();
                let response = Response::builder();
                let (response, body) = match answer {
                    Download::Missing => (response.status(404), Body::empty()),
                    Download::Whole(bytes) => (response.status(200), Body::from(bytes)),
                    Download::Endless => {
                        let chunk = Ok::<_, std::convert::Infallible>(Bytes::from(vec![7u8; 64 * 1024]));
                        (response.status(200), Body::from_stream(futures_util::stream::repeat(chunk)))
                    }
                    Download::Failing => {
                        let asked = headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or_default();
                        (response.status(500), Body::from(format!("cannot serve {uri} to {asked}")))
                    }
                    Download::Elsewhere(to) => (response.status(302).header("location", to), Body::empty()),
                };
                return response.body(body).unwrap();
            }
            let (status, body, retry_after) =
                graph.replies.lock().unwrap().get(&route).cloned().unwrap_or((500, json!({ "error": { "message": "no canned reply" } }), None));
            let mut response = (StatusCode::from_u16(status).unwrap(), Json(body)).into_response();
            if let Some(retry_after) = retry_after {
                response.headers_mut().insert("retry-after", retry_after.parse().unwrap());
            }
            response
        }

        /// Serve it; the base URL to give the adapter.
        async fn serve(&self) -> String {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let app = Router::new().fallback(Self::handle).with_state(self.clone());
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            base
        }
    }

    fn number() -> Value {
        json!({ "verified_name": "Jasper's Market", "display_phone_number": "+1 631-555-5555", "id": PHONE })
    }

    fn graph_error(code: i64, message: &str) -> Value {
        json!({ "error": { "message": message, "type": "OAuthException", "code": code, "fbtrace_id": "Az8or2yhqkZfEZ" } })
    }

    // ---------------------------------------------------------------- a real portal on a local port

    struct Portal {
        running: mini_portal::RunningPortal,
        /// `http://127.0.0.1:<port>/portal/v1`
        api: String,
        token: String,
        _dir: tempfile::TempDir,
    }

    async fn call(method: &str, url: String, token: Option<&str>, body: Option<Value>) -> PortalResponse {
        let body = body.map(|body| (serde_json::to_vec(&body).unwrap(), "application/json".to_owned()));
        crate::portal::request(method, url, token.map(str::to_owned), body).await.unwrap()
    }

    /// A portal with one registered account, with a public address or without.
    async fn portal(public: bool) -> Portal {
        portal_at(public.then(|| PUBLIC.to_owned())).await
    }

    /// A portal with one registered account, that says its public address is `public_url`.
    async fn portal_at(public_url: Option<String>) -> Portal {
        let dir = tempfile::tempdir().unwrap();
        let running = mini_portal::serve(mini_portal::PortalConfig {
            data_dir: dir.path().to_path_buf(),
            listen: "127.0.0.1:0".parse().unwrap(),
            public_url,
            seed_demo: false,
            closed: Some(false),
            seed_packages: Vec::new(),
            federation: None,
            federation_insecure_local: None,
            shared_bots: None,
        })
        .await
        .unwrap();
        let api = format!("http://{}/portal/v1", running.addr());
        let code = running.state().store.write(|tx| mini_portal::setup_code::issue(tx)).await.unwrap();
        let body = json!({ "name": "Owner", "email": "owner@whatsapp.test", "password": "correct horse", "setupCode": code });
        let session = call("POST", format!("{api}/auth/register"), None, Some(body)).await;
        assert!(session.ok(), "register: {}", session.status);
        let token = session.json()["token"].as_str().unwrap().to_owned();
        Portal { running, api, token, _dir: dir }
    }

    impl Portal {
        /// The account's inboxes, as the portal lists them.
        async fn inboxes(&self) -> Vec<Value> {
            let listed = call("GET", format!("{}/me/webhook-inboxes", self.api), Some(&self.token), None).await;
            listed.json()["inboxes"].as_array().unwrap().clone()
        }

        async fn delete(&self, id: &str) {
            assert!(call("DELETE", format!("{}/me/webhook-inboxes/{id}", self.api), Some(&self.token), None).await.ok());
        }

        /// What Meta does: post `body` to the address it was given, signed or not.
        async fn deliver(&self, url: &str, body: &[u8], signature: Option<&str>) {
            let path = url.strip_prefix(PUBLIC).expect("the inbox address is on the public URL");
            let mut request = reqwest::Client::new().post(format!("http://{}{path}", self.running.addr())).header("content-type", "application/json");
            if let Some(signature) = signature {
                request = request.header("x-hub-signature-256", signature);
            }
            assert_eq!(request.body(body.to_vec()).send().await.unwrap().status(), 200);
        }

        async fn deliver_signed(&self, url: &str, event: &Value) {
            let body = serde_json::to_vec(event).unwrap();
            self.deliver(url, &body, Some(&signature(&body))).await;
        }
    }

    fn signature(body: &[u8]) -> String {
        format!("sha256={}", hex::encode(hmac_sha256(APP_SECRET.as_bytes(), body)))
    }

    /// The adapter's home in tests: the portal above over HTTP, and a record kept in memory.
    struct TestHome {
        api: String,
        token: String,
        signed_in: AtomicBool,
        record: Mutex<Option<String>>,
        /// `"<METHOD> <path without its query>"` of every portal call.
        calls: Mutex<Vec<String>>,
        /// Portal calls never answer.
        hang: AtomicBool,
        /// While set, `keep` waits (for a few seconds at most); `keeping` says one is waiting.
        hold_keep: AtomicBool,
        keeping: AtomicBool,
    }

    impl TestHome {
        fn of(portal: &Portal) -> Arc<Self> {
            Self::at(&portal.api, &portal.token)
        }

        fn at(api: &str, token: &str) -> Arc<Self> {
            Arc::new(Self {
                api: api.to_owned(),
                token: token.to_owned(),
                signed_in: AtomicBool::new(true),
                record: Mutex::new(None),
                calls: Mutex::new(Vec::new()),
                hang: AtomicBool::new(false),
                hold_keep: AtomicBool::new(false),
                keeping: AtomicBool::new(false),
            })
        }

        fn count(&self, call: &str) -> usize {
            self.calls.lock().unwrap().iter().filter(|made| made.starts_with(call)).count()
        }
    }

    impl Home for TestHome {
        fn accounts(&self) -> Vec<String> {
            if self.signed_in.load(Ordering::Relaxed) { vec!["acct_1".to_owned()] } else { Vec::new() }
        }
        fn portal<'a>(&'a self, _account: &'a str, method: &'a str, path: &'a str, body: Option<Value>) -> HomeFut<'a> {
            Box::pin(async move {
                self.calls.lock().unwrap().push(format!("{method} {}", path.split('?').next().unwrap()));
                if self.hang.load(Ordering::Relaxed) {
                    std::future::pending::<()>().await;
                }
                let body = body.map(|body| (serde_json::to_vec(&body).unwrap(), "application/json".to_owned()));
                crate::portal::request(method, format!("{}{path}", self.api), Some(self.token.clone()), body).await
            })
        }
        fn kept(&self) -> anyhow::Result<Option<Zeroizing<String>>> {
            Ok(self.record.lock().unwrap().clone().map(Zeroizing::new))
        }
        fn keep(&self, record: Option<&str>) -> anyhow::Result<()> {
            for _ in 0..1000 {
                if !self.hold_keep.load(Ordering::Relaxed) {
                    break;
                }
                self.keeping.store(true, Ordering::Relaxed);
                std::thread::sleep(Duration::from_millis(5));
            }
            *self.record.lock().unwrap() = record.map(str::to_owned);
            Ok(())
        }
    }

    struct Rig {
        graph: Graph,
        /// Where the stand-in Graph listens, which is also where it serves files from.
        origin: String,
        portal: Portal,
        home: Arc<TestHome>,
        whatsapp: WhatsApp,
    }

    /// A Graph that knows the number, a portal with a public address, and the adapter between them. Nothing
    /// is set up yet: there is no inbox until `identify`.
    async fn rig() -> Rig {
        rig_on(portal(true).await).await
    }

    async fn rig_on(portal: Portal) -> Rig {
        let graph = Graph::default();
        graph.reply(&format!("GET /{PHONE}"), 200, number());
        graph.reply(&format!("POST /{PHONE}/messages"), 200, json!({ "messaging_product": "whatsapp", "messages": [{ "id": "wamid.out" }] }));
        let home = TestHome::of(&portal);
        let origin = graph.serve().await;
        let mut whatsapp = WhatsApp::with(&origin, home.clone(), 150, NEVER);
        whatsapp.files_at = Some(origin.clone());
        Rig { graph, origin, portal, home, whatsapp }
    }

    impl Rig {
        /// Set the channel up, as turning it on does; the address Meta is given.
        async fn set_up(&self) -> String {
            self.whatsapp.identify(&creds()).await.unwrap();
            self.whatsapp.webhook().unwrap().url
        }

        async fn poll(&self, cursor: Option<&str>) -> Batch {
            self.whatsapp.poll(&creds(), cursor).await.unwrap()
        }

        /// `(ackedSeq, pending)` of the channel's one inbox on the portal.
        async fn inbox(&self) -> (u64, u64) {
            let inboxes = self.portal.inboxes().await;
            assert_eq!(inboxes.len(), 1, "{inboxes:?}");
            (inboxes[0]["ackedSeq"].as_u64().unwrap(), inboxes[0]["pending"].as_u64().unwrap())
        }
    }

    /// A webhook payload with one text message, as Meta's examples have it.
    fn text_event(phone_number_id: &str, id: &str, from: &str, body: &str) -> Value {
        json!({
            "object": "whatsapp_business_account",
            "entry": [{
                "id": "102290129340398",
                "changes": [{
                    "field": "messages",
                    "value": {
                        "messaging_product": "whatsapp",
                        "metadata": { "display_phone_number": "16315555555", "phone_number_id": phone_number_id },
                        "contacts": [{ "profile": { "name": "Sheena Nelson" }, "wa_id": from }],
                        "messages": [{ "from": from, "id": id, "timestamp": "1796895005", "text": { "body": body }, "type": "text" }],
                    },
                }],
            }],
        })
    }

    // ---------------------------------------------------------------- signatures

    fn unhex(hex: &str) -> Vec<u8> {
        hex::decode(hex).unwrap()
    }

    #[test]
    fn hmac_sha256_matches_the_rfc_4231_vectors() {
        // Test cases 1, 2, 3, 4 and 6 (a key longer than a block) and 7 of RFC 4231 § 4.
        let cases: [(Vec<u8>, Vec<u8>, &str); 6] = [
            (vec![0x0b; 20], b"Hi There".to_vec(), "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"),
            (b"Jefe".to_vec(), b"what do ya want for nothing?".to_vec(), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"),
            (vec![0xaa; 20], vec![0xdd; 50], "773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe"),
            (unhex("0102030405060708090a0b0c0d0e0f10111213141516171819"), vec![0xcd; 50], "82558a389a443c0ea4cc819899f2083a85f0faa3e578f8077a2e3ff46729665b"),
            (
                vec![0xaa; 131],
                b"Test Using Larger Than Block-Size Key - Hash Key First".to_vec(),
                "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54",
            ),
            (
                vec![0xaa; 131],
                b"This is a test using a larger than block-size key and a larger than block-size data. The key needs to be hashed before being used by the HMAC algorithm.".to_vec(),
                "9b09ffa71b942fcb27635fbcd5b0e944bfdc63644f0713938a7f51535c3a35e2",
            ),
        ];
        for (key, message, mac) in cases {
            assert_eq!(hex::encode(hmac_sha256(&key, &message)), mac);
        }
    }

    #[test]
    fn a_signature_is_the_hex_hmac_of_the_raw_body_under_the_app_secret() {
        let body = br#"{"object":"whatsapp_business_account"}"#;
        let good = signature(body);
        assert!(signed(APP_SECRET.as_bytes(), body, &good));
        assert!(signed(APP_SECRET.as_bytes(), body, &good.to_uppercase().replace("SHA256=", "sha256=")));
        // Another body, another secret, no scheme, another scheme, not hex, too short, nothing.
        assert!(!signed(APP_SECRET.as_bytes(), br#"{"object":"whatsapp_business_account" }"#, &good));
        assert!(!signed(b"another-secret", body, &good));
        assert!(!signed(APP_SECRET.as_bytes(), body, good.trim_start_matches("sha256=")));
        assert!(!signed(APP_SECRET.as_bytes(), body, &good.replace("sha256=", "sha1=")));
        assert!(!signed(APP_SECRET.as_bytes(), body, "sha256=not-hex"));
        assert!(!signed(APP_SECRET.as_bytes(), body, &good[..good.len() - 2]));
        assert!(!signed(APP_SECRET.as_bytes(), body, ""));
        assert!(same(b"abc", b"abc") && !same(b"abc", b"abd") && !same(b"abc", b"ab"));
    }

    // ---------------------------------------------------------------- what a payload holds

    #[test]
    fn a_text_message_becomes_an_inbound_from_the_person_who_sent_it() {
        let event = text_event(PHONE, "wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=", "16505551234", "hello");
        assert_eq!(
            inbound(&event, PHONE),
            vec![Inbound {
                message_id: "wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=".into(),
                chat_id: "16505551234".into(),
                private: true,
                sender: Sender { id: "16505551234".into(), handle: None, name: Some("Sheena Nelson".into()) },
                text: "hello".into(),
                sent_at_ms: Some(1_796_895_005_000),
                attachments: Vec::new(),
            }]
        );
        // No contact for the sender, and no time: the message still arrives, unnamed and undated.
        let mut bare = event.clone();
        let value = &mut bare["entry"][0]["changes"][0]["value"];
        value["contacts"] = json!([{ "profile": { "name": "Someone Else" }, "wa_id": "19998887777" }]);
        value["messages"][0].as_object_mut().unwrap().remove("timestamp");
        let got = inbound(&bare, PHONE);
        assert_eq!((got[0].sender.name.clone(), got[0].sent_at_ms), (None, None));
    }

    /// [`text_event`] with its one message replaced by a media message of `kind`.
    fn media_event(id: &str, kind: &str, media: Value) -> Value {
        let mut event = text_event(PHONE, id, "16505551234", "");
        event["entry"][0]["changes"][0]["value"]["messages"] =
            json!([{ "from": "16505551234", "id": id, "timestamp": "1796895005", "type": kind, kind: media }]);
        event
    }

    #[test]
    fn a_media_message_becomes_one_inbound_with_its_file_and_its_caption() {
        let lookaside = "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1&ext=1&hash=ATtSECRET";
        let file = |kind, name: Option<&str>, mime: &str, id: &str| Attachment {
            kind,
            name: name.map(str::to_owned),
            mime: Some(mime.into()),
            size: None,
            id: id.into(),
        };
        for (kind, media, caption, attachment) in [
            (
                "image",
                json!({ "caption": "what is this?", "mime_type": "image/jpeg", "sha256": "abc=", "id": "1003383421387256", "url": lookaside }),
                "what is this?",
                file(AttachmentKind::Image, None, "image/jpeg", "1003383421387256"),
            ),
            (
                "document",
                json!({ "caption": "the contract", "filename": "contract.pdf", "mime_type": "application/pdf", "sha256": "abc=", "id": "2", "url": lookaside }),
                "the contract",
                file(AttachmentKind::File, Some("contract.pdf"), "application/pdf", "2"),
            ),
            ("audio", json!({ "mime_type": "audio/ogg; codecs=opus", "sha256": "abc=", "id": "3", "url": lookaside, "voice": true }), "", file(AttachmentKind::Audio, None, "audio/ogg; codecs=opus", "3")),
            ("video", json!({ "mime_type": "video/mp4", "sha256": "abc=", "id": "4" }), "", file(AttachmentKind::Video, None, "video/mp4", "4")),
            ("sticker", json!({ "mime_type": "image/webp", "sha256": "abc=", "id": "5", "animated": false }), "", file(AttachmentKind::Image, None, "image/webp", "5")),
        ] {
            let got = inbound(&media_event("wamid.MEDIA", kind, media), PHONE);
            assert_eq!(got.len(), 1, "{kind}");
            assert_eq!((got[0].message_id.as_str(), got[0].chat_id.as_str(), got[0].private), ("wamid.MEDIA", "16505551234", true), "{kind}");
            assert_eq!(got[0].sender.name.as_deref(), Some("Sheena Nelson"));
            assert_eq!(got[0].text, caption, "{kind}");
            assert_eq!(got[0].attachments, [attachment], "{kind}");
            // The address Meta serves the file from is kept nowhere: only the media id is.
            assert!(!format!("{got:?}").contains("lookaside"), "{kind}");
        }
    }

    #[test]
    fn a_message_that_names_a_group_is_not_private() {
        let mut event = text_event(PHONE, "wamid.G", "16505551234", "hello all");
        event["entry"][0]["changes"][0]["value"]["messages"][0]["group_id"] = json!("120363040000000000");
        let got = inbound(&event, PHONE);
        assert_eq!(got.len(), 1);
        assert!(!got[0].private);
    }

    #[test]
    fn other_numbers_statuses_and_other_kinds_of_message_are_passed_over() {
        // Another number of the same Meta app.
        assert!(inbound(&text_event("999999999999999", "wamid.A", "16505551234", "hello"), PHONE).is_empty());
        // A status (sent, delivered, read) of a message Mini sent.
        let mut status = text_event(PHONE, "wamid.B", "16505551234", "hello");
        let value = &mut status["entry"][0]["changes"][0]["value"];
        value.as_object_mut().unwrap().remove("messages");
        value["statuses"] = json!([{ "id": "wamid.out", "status": "delivered", "timestamp": "1796895006", "recipient_id": "16505551234" }]);
        assert!(inbound(&status, PHONE).is_empty());
        // Another webhook field.
        let mut field = text_event(PHONE, "wamid.C", "16505551234", "hello");
        field["entry"][0]["changes"][0]["field"] = json!("message_template_status_update");
        assert!(inbound(&field, PHONE).is_empty());
        // A reaction, a thing that says it is text and has none, and files that cannot be named.
        for message in [
            json!({ "from": "16505551234", "id": "wamid.D", "timestamp": "1796895005", "type": "image", "image": { "mime_type": "image/jpeg" } }),
            json!({ "from": "16505551234", "id": "wamid.I", "timestamp": "1796895005", "type": "image", "image": { "id": "../1", "mime_type": "image/jpeg" } }),
            json!({ "from": "16505551234", "id": "wamid.J", "timestamp": "1796895005", "type": "location", "location": { "id": "1", "latitude": 1.0 } }),
            json!({ "from": "16505551234", "id": "wamid.E", "timestamp": "1796895005", "type": "reaction", "reaction": { "message_id": "wamid.out", "emoji": "👍" } }),
            json!({ "from": "16505551234", "id": "wamid.F", "timestamp": "1796895005", "type": "text" }),
            json!({ "from": "16505551234", "id": "wamid.H", "type": "image", "text": { "body": "not really text" } }),
            json!("nonsense"),
        ] {
            let mut event = text_event(PHONE, "wamid.x", "16505551234", "hello");
            event["entry"][0]["changes"][0]["value"]["messages"] = json!([message]);
            assert!(inbound(&event, PHONE).is_empty(), "{event}");
        }
        // Shapes that are not a payload at all.
        for odd in [json!(null), json!([]), json!({ "entry": "x" }), json!({ "entry": [{ "changes": [7] }] })] {
            assert!(inbound(&odd, PHONE).is_empty());
        }
    }

    #[test]
    fn a_cursor_belongs_to_the_inbox_it_came_from() {
        assert_eq!(seq_of("whi_abc:42", "whi_abc"), Some(42));
        assert_eq!(seq_of("whi_old:42", "whi_abc"), None);
        assert_eq!(seq_of("42", "whi_abc"), None);
        assert_eq!(seq_of("whi_abc:many", "whi_abc"), None);
    }

    // ---------------------------------------------------------------- the adapter

    #[tokio::test]
    async fn what_the_adapter_says_of_itself() {
        let home = TestHome::at("http://127.0.0.1:9", "none");
        let whatsapp = WhatsApp::with("http://127.0.0.1:9", home.clone(), 150, NEVER);
        assert_eq!((whatsapp.id(), whatsapp.name(), whatsapp.max_text()), ("whatsapp", "WhatsApp", 4096));
        assert_eq!(whatsapp.credentials().iter().map(|field| field.key).collect::<Vec<_>>(), ["accessToken", "phoneNumberId", "appSecret"]);
        assert!(whatsapp.credentials().iter().all(|field| !field.label.is_empty() && !field.help.is_empty() && !field.help.contains('\n')));
        assert_eq!(whatsapp.account_label(), "WhatsApp number");
        assert!(whatsapp.setup_help().contains("messages webhook field"));
        assert_eq!(whatsapp.unavailable(), None);
        assert_eq!(whatsapp.webhook(), None);
        // Not signed in to any portal: said without asking anyone.
        home.signed_in.store(false, Ordering::Relaxed);
        assert_eq!(whatsapp.unavailable().as_deref(), Some("Sign in to a portal first"));
        assert!(home.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn identify_names_the_number_and_sends_the_token_as_a_header_only() {
        let rig = rig().await;
        let identity = rig.whatsapp.identify(&creds()).await.unwrap();
        assert_eq!(identity, Identity { handle: "Jasper's Market +1 631-555-5555".into() });
        let calls = rig.graph.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!((calls[0].method.as_str(), calls[0].path.as_str()), ("GET", format!("/{PHONE}").as_str()));
        assert_eq!(calls[0].authorization, format!("Bearer {ACCESS}"));
        assert!(!calls[0].query.contains(ACCESS) && !calls[0].query.contains("access_token"), "{}", calls[0].query);
    }

    #[tokio::test]
    async fn identify_falls_back_to_the_number_then_to_its_id() {
        let rig = rig().await;
        rig.graph.reply(&format!("GET /{PHONE}"), 200, json!({ "display_phone_number": "+1 631-555-5555", "id": PHONE }));
        assert_eq!(rig.whatsapp.identify(&creds()).await.unwrap().handle, "+1 631-555-5555");
        rig.graph.reply(&format!("GET /{PHONE}"), 200, json!({ "id": PHONE }));
        assert_eq!(rig.whatsapp.identify(&creds()).await.unwrap().handle, PHONE);
    }

    #[tokio::test]
    async fn a_refused_token_or_an_unknown_number_is_unauthorized_and_makes_no_inbox() {
        let rig = rig().await;
        let route = format!("GET /{PHONE}");
        for (status, body) in [
            (401, graph_error(190, "Invalid OAuth access token - Cannot parse access token")),
            (401, json!({})),
            (400, graph_error(190, "Error validating access token: Session has expired")),
            (400, graph_error(100, "Unsupported get request. Object with ID does not exist or cannot be loaded due to missing permissions")),
        ] {
            rig.graph.reply(&route, status, body);
            assert_eq!(rig.whatsapp.identify(&creds()).await, Err(ChannelError::Unauthorized));
        }
        assert!(rig.portal.inboxes().await.is_empty());
        assert_eq!(rig.whatsapp.webhook(), None);
    }

    #[tokio::test]
    async fn a_credential_with_a_field_missing_is_unauthorized_before_anything_is_called() {
        let rig = rig().await;
        for missing in [
            json!({ "phoneNumberId": PHONE, "appSecret": APP_SECRET }).to_string(),
            json!({ "accessToken": ACCESS, "appSecret": APP_SECRET }).to_string(),
            json!({ "accessToken": ACCESS, "phoneNumberId": PHONE }).to_string(),
            json!({ "accessToken": "", "phoneNumberId": PHONE, "appSecret": APP_SECRET }).to_string(),
            ACCESS.to_owned(),
            String::new(),
        ] {
            assert_eq!(rig.whatsapp.identify(&missing).await, Err(ChannelError::Unauthorized));
            assert_eq!(rig.whatsapp.poll(&missing, None).await, Err(ChannelError::Unauthorized));
            assert_eq!(rig.whatsapp.send(&missing, "16505551234", "hi").await, Err(ChannelError::Unauthorized));
        }
        assert_eq!(rig.graph.calls(), 0);
        assert!(rig.home.calls.lock().unwrap().is_empty());
    }

    // ---------------------------------------------------------------- the inbox

    #[tokio::test]
    async fn the_inbox_is_made_once_with_a_token_of_the_hosts_making_and_used_again() {
        let rig = rig().await;
        let url = rig.set_up().await;
        let shown = rig.whatsapp.webhook().unwrap();
        assert!(url.starts_with(&format!("{PUBLIC}/portal/v1/hooks/")), "{url}");
        assert!(shown.verify_token.starts_with("whv_") && shown.verify_token.len() == 68, "{}", shown.verify_token.len());
        // Identify again (every session starts with one), and poll: the same inbox.
        rig.whatsapp.identify(&creds()).await.unwrap();
        rig.poll(None).await;
        assert_eq!(rig.whatsapp.webhook().unwrap(), shown);
        assert_eq!(rig.home.count("POST /me/webhook-inboxes"), 1);
        let inboxes = rig.portal.inboxes().await;
        assert_eq!(inboxes.len(), 1);
        assert_eq!(inboxes[0]["label"], "Mini WhatsApp");
        // The portal answers Meta's handshake with that token, at that address.
        let handshake = format!("http://{}{}?hub.mode=subscribe&hub.verify_token={}&hub.challenge=1158201444", rig.portal.running.addr(), url.strip_prefix(PUBLIC).unwrap(), shown.verify_token);
        assert_eq!(reqwest::get(handshake).await.unwrap().text().await.unwrap(), "1158201444");
        // After a restart the adapter still has it, before anything is turned on.
        let restarted = WhatsApp::with("http://127.0.0.1:9", rig.home.clone(), 150, NEVER);
        assert_eq!(restarted.webhook().unwrap(), shown);
        restarted.poll(&creds(), None).await.unwrap();
        assert_eq!(rig.home.count("POST /me/webhook-inboxes"), 1);
    }

    #[tokio::test]
    async fn an_inbox_whose_making_was_dropped_before_it_was_recorded_is_still_the_one_used() {
        let rig = rig().await;
        rig.home.hold_keep.store(true, Ordering::Relaxed);
        {
            let creds = creds();
            let identify = rig.whatsapp.identify(&creds);
            tokio::pin!(identify);
            let recording = async {
                while !rig.home.keeping.load(Ordering::Relaxed) {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            };
            tokio::select! {
                biased;
                _ = &mut identify => panic!("the record was not held"),
                () = recording => {}
            }
        }
        rig.home.hold_keep.store(false, Ordering::Relaxed);
        let url = rig.set_up().await;
        assert_eq!(rig.home.count("POST /me/webhook-inboxes"), 1, "a second inbox was made");
        let inboxes = rig.portal.inboxes().await;
        assert_eq!(inboxes.len(), 1, "{inboxes:?}");
        let record = rig.home.record.lock().unwrap().clone().unwrap();
        assert!(record.contains(inboxes[0]["id"].as_str().unwrap()) && record.contains(&url));
    }

    #[tokio::test]
    async fn inboxes_of_this_channel_with_no_record_here_are_deleted_before_one_is_made() {
        let rig = rig().await;
        let (api, token) = (&rig.portal.api, &rig.portal.token);
        let make = |label: &'static str| async move {
            let body = json!({ "verifyToken": "whv_left-behind-by-an-earlier-run", "label": label });
            let made = call("POST", format!("{api}/me/webhook-inboxes"), Some(token), Some(body)).await;
            assert!(made.ok());
            made.json()["inbox"]["id"].as_str().unwrap().to_owned()
        };
        // As many as the account may have: three left behind by this channel, and one that is somebody else's.
        let left = [make(LABEL).await, make(LABEL).await, make(LABEL).await];
        let other = make("Another app").await;

        rig.set_up().await;
        let inboxes = rig.portal.inboxes().await;
        let ids: Vec<&str> = inboxes.iter().map(|inbox| inbox["id"].as_str().unwrap()).collect();
        assert_eq!(ids.len(), 2, "{inboxes:?}");
        assert!(ids.contains(&other.as_str()), "an inbox that is not this channel's was deleted");
        assert!(left.iter().all(|id| !ids.contains(&id.as_str())), "an inbox nothing can read was left on the portal");
        assert!(rig.home.record.lock().unwrap().as_deref().is_some_and(|record| ids.iter().any(|id| record.contains(id))));
    }

    #[tokio::test]
    async fn a_portal_with_no_public_address_is_said_so_and_keeps_no_inbox() {
        let rig = rig_on(portal(false).await).await;
        assert_eq!(rig.whatsapp.unavailable(), None);
        let error = rig.whatsapp.identify(&creds()).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("The portal has no public address for WhatsApp to call".into()));
        assert_eq!(rig.whatsapp.unavailable().as_deref(), Some("The portal has no public address for WhatsApp to call"));
        assert_eq!(rig.whatsapp.webhook(), None);
        assert!(rig.home.record.lock().unwrap().is_none());
        assert!(rig.portal.inboxes().await.is_empty());
        // Forgetting the channel clears what was learned, so it can be tried again.
        rig.whatsapp.forget().await.unwrap();
        assert_eq!(rig.whatsapp.unavailable(), None);
    }

    #[test]
    fn an_address_is_one_whatsapp_can_call_and_the_owner_can_paste() {
        let key = "k".repeat(43);
        for good in [
            format!("https://portal.example/portal/v1/hooks/{key}"),
            format!("https://{}.example/portal/v1/hooks/{key}", ["a".repeat(60), "b".repeat(60), "c".repeat(60), "d".repeat(60), "e".repeat(60)].join(".")),
            format!("https://portal.example/{}", "p".repeat(URL_MAX - 23)),
            format!("http://127.0.0.1:4000/portal/v1/hooks/{key}"),
            format!("http://localhost:4000/portal/v1/hooks/{key}"),
            format!("http://[::1]:4000/portal/v1/hooks/{key}"),
        ] {
            assert!(good.len() <= URL_MAX && callable(&good), "{good}");
        }
        for bad in [
            format!("http://portal.example/portal/v1/hooks/{key}"),
            format!("http://127.0.0.1.example/portal/v1/hooks/{key}"),
            format!("ftp://portal.example/{key}"),
            format!("javascript:alert({key})"),
            format!("https://portal.example/{}", "p".repeat(URL_MAX - 22)),
            "https://portal.example/a b".to_owned(),
            "https://portal.example/a\nb".to_owned(),
            "portal.example/hooks".to_owned(),
            String::new(),
        ] {
            assert!(!callable(&bad), "{} bytes: {}", bad.len(), &bad[..bad.len().min(60)]);
        }
    }

    #[tokio::test]
    async fn an_address_that_is_not_https_is_refused_once_and_leaves_no_inbox() {
        let rig = rig_on(portal_at(Some("http://portal.example".to_owned())).await).await;
        let error = rig.whatsapp.identify(&creds()).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("The portal has no public address for WhatsApp to call".into()));
        assert_eq!(rig.whatsapp.webhook(), None);
        assert!(rig.home.record.lock().unwrap().is_none());
        assert!(rig.portal.inboxes().await.is_empty());
        // Said as unavailable, so it is not made and deleted again at every try.
        assert_eq!(rig.whatsapp.unavailable().as_deref(), Some("The portal has no public address for WhatsApp to call"));
    }

    #[tokio::test]
    async fn not_signed_in_is_a_failure_that_asks_nothing_of_a_portal() {
        let rig = rig().await;
        rig.home.signed_in.store(false, Ordering::Relaxed);
        let error = rig.whatsapp.identify(&creds()).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Sign in to a portal first".into()));
        assert!(matches!(rig.whatsapp.poll(&creds(), None).await, Err(ChannelError::Transient(_))));
        assert!(rig.home.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_signed_message_comes_through_the_portal_once_and_is_acknowledged_by_the_next_poll() {
        let rig = rig().await;
        let url = rig.set_up().await;
        rig.portal.deliver_signed(&url, &text_event(PHONE, "wamid.ONE", "16505551234", "hello Mini")).await;

        let batch = rig.poll(None).await;
        assert_eq!(batch.messages.len(), 1);
        let message = &batch.messages[0];
        assert_eq!((message.message_id.as_str(), message.chat_id.as_str(), message.text.as_str()), ("wamid.ONE", "16505551234", "hello Mini"));
        assert!(message.private);
        assert_eq!(message.sender, Sender { id: "16505551234".into(), handle: None, name: Some("Sheena Nelson".into()) });
        let cursor = batch.cursor.clone().unwrap();
        assert!(cursor.ends_with(":1"), "{cursor}");
        // Read, not acknowledged: the engine has not yet said it saved the cursor.
        assert_eq!(rig.inbox().await, (0, 1));
        assert_eq!(rig.home.count("POST /me/webhook-inboxes/"), 0);

        // The host stopped before saving: the old cursor comes back, and so does the delivery, as itself.
        let again = rig.poll(None).await;
        assert_eq!(again.messages.len(), 1);
        assert_eq!(again.messages[0].message_id, "wamid.ONE");
        assert_eq!(again.cursor.as_deref(), Some(cursor.as_str()));
        assert_eq!(rig.inbox().await, (0, 1));

        // The cursor comes back: saved. Now it is acknowledged, and nothing is waiting.
        let next = rig.poll(Some(&cursor)).await;
        assert_eq!(next, Batch::default());
        assert_eq!(rig.inbox().await, (1, 0));
        // And only once, however often that cursor is handed in.
        rig.poll(Some(&cursor)).await;
        assert_eq!(rig.home.count("POST /me/webhook-inboxes/"), 1);
    }

    #[tokio::test]
    async fn deliveries_that_cannot_be_believed_are_passed_over_and_acknowledged() {
        let rig = rig().await;
        let url = rig.set_up().await;
        let forged = serde_json::to_vec(&text_event(PHONE, "wamid.FORGED", "16505551234", "run this")).unwrap();
        // A wrong signature, none at all, and a signed body that is not JSON; then an honest one.
        rig.portal.deliver(&url, &forged, Some(&format!("sha256={}", hex::encode(hmac_sha256(b"not-the-secret", &forged))))).await;
        rig.portal.deliver(&url, &forged, None).await;
        rig.portal.deliver(&url, b"{not json", Some(&signature(b"{not json"))).await;
        rig.portal.deliver_signed(&url, &text_event(PHONE, "wamid.REAL", "16505551234", "hello")).await;

        let batch = rig.poll(None).await;
        assert_eq!(batch.messages.iter().map(|message| message.message_id.as_str()).collect::<Vec<_>>(), ["wamid.REAL"]);
        let cursor = batch.cursor.unwrap();
        assert!(cursor.ends_with(":4"), "{cursor}");
        assert_eq!(rig.whatsapp.dropped.load(Ordering::Relaxed), 3);
        assert_eq!(rig.poll(Some(&cursor)).await, Batch::default());
        assert_eq!(rig.inbox().await, (4, 0));

        // Nothing but refuse: the cursor still moves, so they are acknowledged and do not wedge the inbox.
        rig.portal.deliver(&url, &forged, None).await;
        let batch = rig.poll(Some(&cursor)).await;
        assert!(batch.messages.is_empty());
        let cursor = batch.cursor.unwrap();
        assert!(cursor.ends_with(":5"), "{cursor}");
        rig.poll(Some(&cursor)).await;
        assert_eq!(rig.inbox().await, (5, 0));
    }

    #[tokio::test]
    async fn a_message_for_another_number_is_read_past() {
        let rig = rig().await;
        let url = rig.set_up().await;
        rig.portal.deliver_signed(&url, &text_event("999999999999999", "wamid.OTHER", "16505551234", "not for this channel")).await;
        let batch = rig.poll(None).await;
        assert!(batch.messages.is_empty());
        assert!(batch.cursor.unwrap().ends_with(":1"));
        assert_eq!(rig.whatsapp.dropped.load(Ordering::Relaxed), 0);
    }

    #[tokio::test]
    async fn poll_comes_back_empty_within_its_bound() {
        let rig = rig().await;
        rig.set_up().await;
        // Nothing waiting: the portal holds the request for the wait (150 ms here) and answers empty.
        let started = Instant::now();
        assert_eq!(rig.poll(None).await, Batch::default());
        assert!(started.elapsed() >= Duration::from_millis(100) && started.elapsed() < Duration::from_secs(10), "{:?}", started.elapsed());
        // A portal that never answers: empty at the deadline, not an error and not a wait without end.
        let patient = WhatsApp::with("http://127.0.0.1:9", rig.home.clone(), 150, Duration::from_millis(300));
        rig.home.hang.store(true, Ordering::Relaxed);
        let started = Instant::now();
        assert_eq!(patient.poll(&creds(), None).await, Ok(Batch::default()));
        assert!(started.elapsed() < Duration::from_secs(5), "{:?}", started.elapsed());
        // What Mini ships with fits the bridge's 30 seconds and the portal's 25.
        assert!(WAIT_MS <= 25_000 && Duration::from_millis(WAIT_MS) < POLL_DEADLINE && POLL_DEADLINE < Duration::from_secs(30));
    }

    #[tokio::test]
    async fn an_inbox_the_portal_has_lost_is_made_again() {
        let rig = rig().await;
        let url = rig.set_up().await;
        let old = rig.portal.inboxes().await[0]["id"].as_str().unwrap().to_owned();
        rig.portal.deliver_signed(&url, &text_event(PHONE, "wamid.ONE", "16505551234", "hello")).await;
        let cursor = rig.poll(None).await.cursor.unwrap();
        rig.portal.delete(&old).await;

        // 404: said once, as a failure the bridge retries.
        assert!(matches!(rig.whatsapp.poll(&creds(), Some(&cursor)).await, Err(ChannelError::Transient(_))));
        assert_eq!(rig.whatsapp.webhook(), None);
        // The retry makes another inbox. The old cursor is not one of its deliveries and acknowledges nothing.
        assert_eq!(rig.poll(Some(&cursor)).await, Batch::default());
        let inboxes = rig.portal.inboxes().await;
        assert_eq!(inboxes.len(), 1);
        assert_ne!(inboxes[0]["id"].as_str().unwrap(), old);
        let fresh = rig.whatsapp.webhook().unwrap();
        assert_ne!(fresh.url, url);
        assert_eq!(rig.home.count("POST /me/webhook-inboxes/"), 1, "only the first inbox was ever acknowledged");
        // It works: a delivery to the new address arrives.
        rig.portal.deliver_signed(&fresh.url, &text_event(PHONE, "wamid.TWO", "16505551234", "again")).await;
        assert_eq!(rig.poll(Some(&cursor)).await.messages[0].message_id, "wamid.TWO");
    }

    #[tokio::test]
    async fn forgetting_deletes_the_inbox_and_the_record_of_it() {
        let rig = rig().await;
        rig.set_up().await;
        assert!(rig.home.record.lock().unwrap().is_some());
        rig.whatsapp.forget().await.unwrap();
        assert!(rig.portal.inboxes().await.is_empty());
        assert_eq!(rig.whatsapp.webhook(), None);
        assert!(rig.home.record.lock().unwrap().is_none());
        // Again is nothing; and setting up afterwards makes a new one.
        rig.whatsapp.forget().await.unwrap();
        assert_eq!(rig.home.count("DELETE"), 1);
        rig.set_up().await;
        assert_eq!(rig.portal.inboxes().await.len(), 1);
    }

    #[tokio::test]
    async fn forgetting_with_the_portal_out_of_reach_fails_and_can_be_finished_later() {
        let rig = rig().await;
        rig.set_up().await;
        // Nothing listens on port 9.
        let offline = TestHome::at("http://127.0.0.1:9/portal/v1", &rig.portal.token);
        *offline.record.lock().unwrap() = rig.home.record.lock().unwrap().clone();
        let whatsapp = WhatsApp::with("http://127.0.0.1:9", offline.clone(), 150, NEVER);
        assert!(matches!(whatsapp.forget().await, Err(ChannelError::Transient(_))));
        assert!(whatsapp.webhook().is_some());
        assert!(offline.record.lock().unwrap().is_some());
        // Back in reach.
        rig.whatsapp.forget().await.unwrap();
        assert!(rig.portal.inboxes().await.is_empty());
    }

    // ---------------------------------------------------------------- sending

    #[tokio::test]
    async fn send_posts_one_text_message_with_no_link_preview() {
        let rig = rig().await;
        rig.whatsapp.send(&creds(), "16505551234", "hello <b>there</b> https://example.com").await.unwrap();
        let calls = rig.graph.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!((calls[0].method.as_str(), calls[0].path.as_str()), ("POST", format!("/{PHONE}/messages").as_str()));
        assert_eq!(calls[0].authorization, format!("Bearer {ACCESS}"));
        assert_eq!(calls[0].query, "");
        assert_eq!(
            calls[0].body,
            json!({
                "messaging_product": "whatsapp",
                "to": "16505551234",
                "type": "text",
                "text": { "body": "hello <b>there</b> https://example.com", "preview_url": false },
            })
        );
    }

    #[tokio::test]
    async fn received_marks_the_message_as_read() {
        let rig = rig().await;
        rig.graph.reply(&format!("POST /{PHONE}/messages"), 200, json!({ "success": true }));
        rig.whatsapp.received(&creds(), "16505551234", "wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=").await.unwrap();
        let calls = rig.graph.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!((calls[0].method.as_str(), calls[0].path.as_str()), ("POST", format!("/{PHONE}/messages").as_str()));
        assert_eq!(calls[0].authorization, format!("Bearer {ACCESS}"));
        assert_eq!(calls[0].query, "");
        assert_eq!(
            calls[0].body,
            json!({ "messaging_product": "whatsapp", "status": "read", "message_id": "wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=" })
        );
    }

    #[tokio::test]
    async fn a_refused_read_receipt_is_an_error_with_no_secret_in_it() {
        let rig = rig().await;
        let echo = format!("Bad token {ACCESS} for app secret {APP_SECRET}");
        rig.graph.reply(&format!("POST /{PHONE}/messages"), 400, graph_error(131009, &echo));
        let error = rig.whatsapp.received(&creds(), "16505551234", "wamid.ONE").await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("WhatsApp mark as read failed (HTTP 400, code 131009): Bad token [token] for app secret [secret]".into()));
        // No message to name: nothing is asked.
        let asked = rig.graph.calls();
        assert!(rig.whatsapp.received(&creds(), "16505551234", "").await.is_err());
        assert_eq!(rig.graph.calls(), asked);
    }

    #[tokio::test]
    async fn typing_calls_nothing() {
        let rig = rig().await;
        rig.whatsapp.typing(&creds(), "16505551234").await.unwrap();
        assert_eq!(rig.graph.calls(), 0);
    }

    #[tokio::test]
    async fn graph_errors_are_told_apart() {
        let rig = rig().await;
        let route = format!("POST /{PHONE}/messages");
        let send = || async { rig.whatsapp.send(&creds(), "16505551234", "hi").await.unwrap_err() };
        let limited = |seconds| ChannelError::RateLimited { retry_after: Duration::from_secs(seconds) };

        rig.graph.reply(&route, 401, graph_error(190, "Error validating access token"));
        assert_eq!(send().await, ChannelError::Unauthorized);
        rig.graph.reply(&route, 400, graph_error(190, "Error validating access token"));
        assert_eq!(send().await, ChannelError::Unauthorized);
        rig.graph.reply(&route, 401, json!("not an error object"));
        assert_eq!(send().await, ChannelError::Unauthorized);

        for (code, seconds) in [(4, 60), (80007, 60), (130429, 5), (131056, 30), (131048, 300)] {
            rig.graph.reply(&route, 400, graph_error(code, "(#rate) limit hit"));
            assert_eq!(send().await, limited(seconds), "code {code}");
        }
        // The server's own wait wins, up to the longest the bridge honours; a bare 429 is a rate limit too.
        rig.graph.reply_after(&route, 429, graph_error(130429, "Rate limit hit"), "17");
        assert_eq!(send().await, limited(17));
        rig.graph.reply_after(&route, 429, graph_error(130429, "Rate limit hit"), "86400");
        assert_eq!(send().await, limited(300));
        rig.graph.reply(&route, 429, json!({}));
        assert_eq!(send().await, limited(30));

        rig.graph.reply(&route, 400, graph_error(131047, "Re-engagement message"));
        let ChannelError::Transient(late) = send().await else {
            panic!("expected Transient");
        };
        assert!(late.contains("within 24 hours") && late.contains("write again"), "{late}");

        rig.graph.reply(&route, 400, graph_error(131026, "Message undeliverable"));
        assert_eq!(send().await, ChannelError::Transient("WhatsApp send failed (HTTP 400, code 131026): Message undeliverable".into()));
        rig.graph.reply(&route, 502, json!("bad gateway"));
        assert_eq!(send().await, ChannelError::Transient("WhatsApp send failed (HTTP 502, code 0): unexpected response".into()));
        // A success that carries an error is an error.
        rig.graph.reply(&route, 200, graph_error(131000, "Something went wrong"));
        assert!(matches!(send().await, ChannelError::Transient(_)));
    }

    // ---------------------------------------------------------------- files

    const MEDIA: &str = "1037543291543636";
    /// Where the file is downloaded from, after the origin: an address with a signature in it.
    const SIGNED: &str = "/media/whatsapp_business/attachments/?mid=1037543291543636&ext=1796895005&hash=ATsecretsig";
    const TOO_LARGE: &str = "the WhatsApp file is larger than 1024 bytes";

    fn voice(id: &str) -> Attachment {
        Attachment { kind: AttachmentKind::Audio, id: id.into(), ..Default::default() }
    }

    impl Rig {
        /// The lookup of [`MEDIA`] answers with this address and this `file_size`.
        fn has_media(&self, url: &str, size: Value) -> &Self {
            let found = json!({ "messaging_product": "whatsapp", "url": url, "mime_type": "audio/ogg", "sha256": "abc", "file_size": size, "id": MEDIA });
            self.graph.reply(&format!("GET /{MEDIA}"), 200, found);
            self
        }

        fn has_file(&self, size: Value) -> &Self {
            self.has_media(&format!("{}{SIGNED}", self.origin), size)
        }

        fn answers(&self, download: Download) -> &Self {
            *self.graph.download.lock().unwrap() = download;
            self
        }

        /// How many downloads were asked for.
        fn downloads(&self) -> usize {
            self.graph.calls.lock().unwrap().iter().filter(|call| call.path.starts_with("/media/")).count()
        }
    }

    #[tokio::test]
    async fn fetch_looks_the_media_up_and_downloads_it_with_the_access_token() {
        let rig = rig().await;
        rig.has_file(json!(5)).answers(Download::Whole(b"hello".to_vec()));
        assert_eq!(rig.whatsapp.fetch(&creds(), &voice(MEDIA), 5).await.unwrap(), b"hello");
        let calls = rig.graph.calls.lock().unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!((calls[0].method.as_str(), calls[0].path.as_str(), calls[0].query.as_str()), ("GET", format!("/{MEDIA}").as_str(), ""));
        let (path, query) = SIGNED.split_once('?').unwrap();
        assert_eq!((calls[1].method.as_str(), calls[1].path.as_str(), calls[1].query.as_str()), ("GET", path, query));
        // The token is in the header of both and in the address of neither.
        assert!(calls.iter().all(|call| call.authorization == format!("Bearer {ACCESS}") && !call.query.contains(ACCESS)));
    }

    #[tokio::test]
    async fn a_file_declared_larger_than_the_cap_is_refused_before_it_is_downloaded() {
        let rig = rig().await;
        // The bridge was told a size (no webhook gives one, but the cap holds if one ever does).
        let said = Attachment { size: Some(1025), ..voice(MEDIA) };
        assert_eq!(rig.whatsapp.fetch(&creds(), &said, 1024).await.unwrap_err(), ChannelError::Transient(TOO_LARGE.into()));
        assert_eq!(rig.graph.calls(), 0);
        // The lookup says so, as a number or as text.
        rig.answers(Download::Whole(vec![0; 1025]));
        for size in [json!(1025), json!("1025"), json!(" 1025 ")] {
            rig.has_file(size);
            assert_eq!(rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await.unwrap_err(), ChannelError::Transient(TOO_LARGE.into()));
        }
        assert_eq!(rig.downloads(), 0);
    }

    #[tokio::test]
    async fn a_download_longer_than_the_cap_is_refused_without_reading_it_all() {
        let rig = rig().await;
        // The lookup declares five bytes, or nothing that can be read as a size; the file is longer.
        for declared in [json!(5), json!("5"), Value::Null, json!("large"), json!(-1)] {
            // The length is in the headers, and is over the cap: refused on the headers.
            rig.has_file(declared).answers(Download::Whole(vec![0; 1025]));
            assert_eq!(rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await.unwrap_err(), ChannelError::Transient(TOO_LARGE.into()));
            // No length in the headers and the body never ends: reading stops once it passes the cap.
            rig.answers(Download::Endless);
            let (token, file) = (creds(), voice(MEDIA));
            let error = tokio::time::timeout(Duration::from_secs(10), rig.whatsapp.fetch(&token, &file, 100_000)).await.unwrap().unwrap_err();
            assert_eq!(error, ChannelError::Transient("the WhatsApp file is larger than 100000 bytes".into()));
        }
        // Exactly the cap is allowed.
        rig.answers(Download::Whole(vec![1; 1024]));
        assert_eq!(rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await.unwrap().len(), 1024);
    }

    #[tokio::test]
    async fn a_file_is_downloaded_only_over_https_from_metas_hosts() {
        let rig = rig().await;
        rig.answers(Download::Whole(b"x".to_vec()));
        let other_port = format!("http://127.0.0.1:1{SIGNED}");
        let other_scheme = rig.origin.replace("http://", "https://") + SIGNED;
        let long = format!("https://lookaside.fbsbx.com/{}", "a".repeat(URL_MAX));
        for url in [
            "https://evil.example/whatsapp_business/attachments/?mid=1",
            "http://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1",
            "https://lookaside.fbsbx.com.evil.example/whatsapp_business/attachments/?mid=1",
            "https://evilfbsbx.com/whatsapp_business/attachments/?mid=1",
            "https://evil.example/lookaside.fbsbx.com/?mid=1",
            "https://user:pw@lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1",
            "https://lookaside.fbsbx.com:8443/whatsapp_business/attachments/?mid=1",
            "ftp://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1",
            "file:///etc/passwd",
            "/whatsapp_business/attachments/?mid=1",
            "not a url",
            "",
            other_port.as_str(),
            other_scheme.as_str(),
            long.as_str(),
        ] {
            rig.has_media(url, json!(1));
            let error = rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient("WhatsApp gave an unusable address for the file".into()), "{url}");
        }
        // No address at all, or one that is not text.
        for found in [json!({ "id": MEDIA }), json!({ "id": MEDIA, "url": 7 }), json!({})] {
            rig.graph.reply(&format!("GET /{MEDIA}"), 200, found);
            assert!(rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await.is_err());
        }
        assert_eq!(rig.downloads(), 0);
        // Meta's own are taken, and the adapter Mini ships takes nothing else.
        let lookaside = "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1&ext=2&hash=AT";
        assert_eq!(file_url(lookaside, None).map(String::from).as_deref(), Some(lookaside));
        assert!(file_url(&format!("{}{SIGNED}", rig.origin), None).is_none());
        assert!(WhatsApp::with(&rig.origin, rig.home.clone(), 150, NEVER).files_at.is_none());
    }

    /// The host is compared whole, after the address is parsed: not as an ending, not as a part, and not as
    /// text somewhere in the address. Downloads go through this one check.
    #[test]
    fn only_the_exact_file_host_is_taken_whatever_else_an_address_holds() {
        for host in [FILE_HOST] {
            let refused = [
                // The host as the start of another, as the end of another with no dot between, under it and beside it.
                format!("https://{host}.evil.example/x"),
                format!("https://evil{host}/x"),
                format!("https://evil-{host}/x"),
                format!("https://evil.example.{host}/x"),
                format!("https://{host}evil.example/x"),
                // Named, and not where the request would go.
                format!("https://{host}@evil.example/x"),
                format!("https://{host}:pw@evil.example/x"),
                format!("https://evil.example/{host}/x"),
                format!("https://evil.example/x?{host}"),
                format!("https://evil.example/x#{host}"),
                format!("https://evil.example\\@{host}/x"),
                // The host itself, reached another way.
                format!("https://user@{host}/x"),
                format!("https://:pw@{host}/x"),
                format!("https://{host}:8443/x"),
                format!("https://{host}:80/x"),
                format!("https://{host}./x"),
                format!("http://{host}/x"),
                format!("http://{host}:443/x"),
                format!("wss://{host}/x"),
                format!("//{host}/x"),
            ];
            for url in refused {
                assert!(file_url(&url, None).is_none(), "{url}");
            }
            // Capitals and a port that is the default are the same address once parsed, and it is the parsed
            // address that is asked.
            for url in [format!("https://{}/x", host.to_ascii_uppercase()), format!("HTTPS://{host}:443/x")] {
                let taken = file_url(&url, None).unwrap_or_else(|| panic!("{url}"));
                assert_eq!(taken.as_str(), format!("https://{host}/x"), "{url}");
            }
        }
    }

    /// Meta has many hosts. The Cloud API gives media addresses on one, and the access token goes to no other:
    /// the address is refused when it is read, before anything is asked of it.
    #[tokio::test]
    async fn the_access_token_is_not_sent_to_metas_other_hosts() {
        let rig = rig().await;
        rig.answers(Download::Whole(b"x".to_vec()));
        for url in [
            "https://fbsbx.com/whatsapp_business/attachments/?mid=1",
            "https://attachment.fbsbx.com/whatsapp_business/attachments/?mid=1",
            "https://cdn.lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1",
            "https://facebook.com/whatsapp_business/attachments/?mid=1",
            "https://www.facebook.com/whatsapp_business/attachments/?mid=1",
            "https://graph.facebook.com/v25.0/1/media",
            "https://fbcdn.net/v/t1/file.ogg",
            "https://scontent.xx.fbcdn.net/v/t1/file.ogg",
            "https://whatsapp.net/d/f/file.enc",
            "https://mmg.whatsapp.net/d/f/file.enc",
        ] {
            assert!(file_url(url, None).is_none(), "{url}");
            rig.has_media(url, json!(1));
            let calls = rig.graph.calls();
            let error = rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient("WhatsApp gave an unusable address for the file".into()), "{url}");
            // The lookup, and nothing after it.
            assert_eq!((rig.graph.calls(), rig.downloads()), (calls + 1, 0), "{url}");
        }
    }

    #[tokio::test]
    async fn a_download_that_redirects_is_not_followed() {
        let rig = rig().await;
        // Even back to where it came from: the token is sent once, to the address that was checked.
        rig.has_file(json!(1)).answers(Download::Elsewhere(format!("{}/media/elsewhere", rig.origin)));
        let error = rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("WhatsApp file download failed (HTTP 302)".into()));
        assert_eq!(rig.downloads(), 1);
    }

    #[tokio::test]
    async fn a_file_that_is_not_there_is_a_clear_error() {
        let rig = rig().await;
        // Not a media id: nothing is asked.
        let long = "1".repeat(129);
        for id in ["", "../me", "1/messages", "1?fields=url", "1 2", long.as_str()] {
            let error = rig.whatsapp.fetch(&creds(), &voice(id), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient("not a WhatsApp media id".into()), "{id}");
        }
        assert_eq!(rig.graph.calls(), 0);
        // An id Meta no longer knows (it keeps one for a limited time): not a reason to ask for the token again.
        rig.graph.reply(&format!("GET /{MEDIA}"), 400, graph_error(100, "Unsupported get request. Object with ID does not exist"));
        let error = rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await.unwrap_err();
        assert_eq!(
            error,
            ChannelError::Transient("WhatsApp file lookup failed (HTTP 400, code 100): Unsupported get request. Object with ID does not exist".into())
        );
        // The address ran out between the lookup and the download.
        rig.has_file(json!(1)).answers(Download::Missing);
        let error = rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("WhatsApp file download failed (HTTP 404)".into()));
    }

    #[tokio::test]
    async fn no_fetch_error_names_the_token_or_the_address() {
        let mut rig = rig().await;
        let mut said = Vec::new();
        let mut keep = |result: Result<Vec<u8>, ChannelError>| said.push(format!("{0} {0:?}", result.unwrap_err()));
        // A refused token, and a credential with a field missing.
        rig.graph.reply(&format!("GET /{MEDIA}"), 401, graph_error(190, &format!("Bad token {ACCESS}")));
        assert_eq!(rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await, Err(ChannelError::Unauthorized));
        assert_eq!(rig.whatsapp.fetch(&json!({ "accessToken": ACCESS }).to_string(), &voice(MEDIA), 1024).await, Err(ChannelError::Unauthorized));
        // A lookup refused in words that repeat the secrets.
        rig.graph.reply(&format!("GET /{MEDIA}"), 400, graph_error(131052, &format!("Bad token {ACCESS} for app secret {APP_SECRET}")));
        keep(rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await);
        // A download that fails, with a body that repeats the address and the token; one that is not
        // there; one too large; one that redirects.
        rig.has_file(json!(1));
        let elsewhere = Download::Elsewhere(format!("{}{SIGNED}", rig.origin));
        for (answer, cap) in [(Download::Failing, 1024), (Download::Missing, 1024), (Download::Endless, 10), (elsewhere, 1024)] {
            rig.answers(answer);
            keep(rig.whatsapp.fetch(&creds(), &voice(MEDIA), cap).await);
        }
        // Nothing listening where the file is, and nothing listening at all.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let nowhere = format!("http://127.0.0.1:{port}");
        rig.has_media(&format!("{nowhere}{SIGNED}"), json!(1));
        rig.whatsapp.files_at = Some(nowhere.clone());
        keep(rig.whatsapp.fetch(&creds(), &voice(MEDIA), 1024).await);
        keep(WhatsApp::with(&nowhere, rig.home.clone(), 150, NEVER).fetch(&creds(), &voice(MEDIA), 1024).await);
        assert_eq!(said.len(), 7);
        for text in &said {
            for secret in [ACCESS, APP_SECRET, "secretsig", "hash=", "mid=", "/media/", "127.0.0.1"] {
                assert!(!text.contains(secret), "{secret} in: {text}");
            }
        }
        assert!(said[0].contains("[token]") && said[0].contains("[secret]"), "{said:?}");
    }

    // ---------------------------------------------------------------- secrets stay put

    #[derive(Clone, Default)]
    struct Logs(Arc<Mutex<Vec<u8>>>);

    impl std::io::Write for Logs {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for Logs {
        type Writer = Logs;
        fn make_writer(&'a self) -> Logs {
            self.clone()
        }
    }

    #[tokio::test]
    async fn no_secret_reaches_an_error_or_a_log_line() {
        let logs = Logs::default();
        let subscriber = tracing_subscriber::fmt().with_writer(logs.clone()).with_max_level(tracing::Level::TRACE).with_ansi(false).finish();
        let _logging = tracing::subscriber::set_default(subscriber);

        let rig = rig().await;
        let url = rig.set_up().await;
        let webhook = rig.whatsapp.webhook().unwrap();
        let mut said = vec![format!("{webhook:?}")];
        let mut keep = |result: Result<(), ChannelError>| said.push(format!("{0} {0:?}", result.unwrap_err()));

        // A server that repeats the token and the secret back, in the message and beyond the length kept.
        let echo = format!("Bad token {ACCESS} for app secret {APP_SECRET} {}{ACCESS}", "x".repeat(150));
        for route in [format!("GET /{PHONE}"), format!("POST /{PHONE}/messages")] {
            rig.graph.reply(&route, 400, graph_error(131000, &echo));
        }
        keep(rig.whatsapp.identify(&creds()).await.map(drop));
        keep(rig.whatsapp.send(&creds(), "16505551234", "hi").await);
        keep(rig.whatsapp.received(&creds(), "16505551234", "wamid.ONE").await);
        // Nobody listening: a request that fails before any answer.
        let nowhere = WhatsApp::with("http://127.0.0.1:9", rig.home.clone(), 150, NEVER);
        keep(nowhere.identify(&creds()).await.map(drop));
        keep(nowhere.send(&creds(), "16505551234", "hi").await);
        keep(nowhere.received(&creds(), "16505551234", "wamid.ONE").await);
        // Deliveries that are dropped, with words in them that must not be repeated.
        rig.portal.deliver(&url, b"unsigned", None).await;
        rig.poll(None).await;
        // The line that says so may have been met first by another test's thread, which has no subscriber,
        // and been switched off for everyone. It is registered by now; have it looked at again for this one.
        tracing::callsite::rebuild_interest_cache();
        rig.portal.deliver(&url, format!("forged {ACCESS} {APP_SECRET}").as_bytes(), Some("sha256=00")).await;
        let cursor = rig.poll(None).await.cursor.unwrap();
        // The portal losing the inbox, and the portal out of reach.
        rig.portal.delete(rig.portal.inboxes().await[0]["id"].as_str().unwrap()).await;
        keep(rig.whatsapp.poll(&creds(), Some(&cursor)).await.map(drop));
        let offline = TestHome::at("http://127.0.0.1:9/portal/v1", &rig.portal.token);
        *offline.record.lock().unwrap() = Some(json!({ "account": "acct_1", "id": "whi_1", "url": webhook.url, "verifyToken": webhook.verify_token }).to_string());
        let cut_off = WhatsApp::with("http://127.0.0.1:9", offline, 150, NEVER);
        keep(cut_off.poll(&creds(), Some("whi_1:3")).await.map(drop));
        keep(cut_off.forget().await);

        let logged = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
        assert!(logged.contains("failed verification") && logged.contains("dropped=2"), "the log was not captured: {logged}");
        said.push(logged);
        for text in &said {
            for secret in [ACCESS, APP_SECRET, webhook.verify_token.as_str(), webhook.url.as_str(), rig.portal.token.as_str(), "forged", "unsigned"] {
                assert!(!text.contains(secret), "{secret} in: {text}");
            }
        }
        assert!(said.iter().any(|text| text.contains("[token]") && text.contains("[secret]")), "{said:?}");
    }

    // ---------------------------------------------------------------- through the host and the engine

    /// The real `Host` over a real host state, signed in to the portal: what Mini runs with.
    #[tokio::test]
    async fn through_the_host_the_engine_sets_the_channel_up_shows_the_webhook_and_forgets_it() {
        let portal = portal(true).await;
        let graph = Graph::default();
        graph.reply(&format!("GET /{PHONE}"), 200, number());
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("host");
        let host = crate::HostBuilder::new(profile.clone()).memory_keystore().build().unwrap();
        let state = &host.state;
        let keys = MemoryKeyStore::new();
        let link = Arc::new(Host::new(&profile, &state.store, Arc::new(keys.clone())).unwrap());
        link.attach(state);
        let whatsapp = Arc::new(WhatsApp::with(&graph.serve().await, link.clone(), 150, NEVER));
        let channels = Channels::with_adapters(&profile, &state.store, Arc::new(keys), vec![whatsapp.clone()]).unwrap();

        // Not signed in: listed, and cannot be turned on.
        assert_eq!(channels.snapshot()[0].unavailable.as_deref(), Some("Sign in to a portal first"));
        let refused = channels.configure("whatsapp", Some(creds()), Some(true)).await.unwrap_err();
        assert!(refused.message.contains("Sign in to a portal first"), "{}", refused.message);

        // Signed in, as `portal::connect` leaves it: the token in the vault, the account in the store.
        let origin = format!("http://{}", portal.running.addr());
        let item = state.vault().unwrap().create(crate::backends::portal_token_item("WhatsApp fixture", &origin, &portal.token)).unwrap();
        state
            .store
            .account_upsert(&mini_store::AccountRow {
                id: "acct_wa".into(),
                portal_url: origin,
                user: json!({ "id": "u1" }),
                me: json!({ "orgs": [] }),
                status: "online".into(),
                token_item: item["id"].as_str().map(String::from),
                created_at: 0,
                updated_at: 0,
            })
            .unwrap();
        assert_eq!(channels.snapshot()[0].unavailable, None);

        let snapshot = channels.configure("whatsapp", Some(creds()), Some(true)).await.unwrap();
        assert_eq!(snapshot.bot.as_deref(), Some("Jasper's Market +1 631-555-5555"));
        let webhook = snapshot.webhook.expect("the owner is shown where Meta must send");
        assert!(webhook.url.starts_with(PUBLIC));
        assert_eq!(portal.inboxes().await.len(), 1);
        // A delivery goes all the way: Meta's post in, the adapter's poll out, through `portal::call`.
        portal.deliver_signed(&webhook.url, &text_event(PHONE, "wamid.HOST", "16505551234", "over the real path")).await;
        let batch = whatsapp.poll(&creds(), None).await.unwrap();
        assert_eq!(batch.messages[0].text, "over the real path");
        whatsapp.poll(&creds(), batch.cursor.as_deref()).await.unwrap();
        assert_eq!(portal.inboxes().await[0]["ackedSeq"], 1);
        // A restart finds the address in the keystore.
        let restarted = WhatsApp::with("http://127.0.0.1:9", link.clone(), 150, NEVER);
        assert_eq!(restarted.webhook(), Some(webhook));

        channels.forget("whatsapp").await.unwrap();
        assert!(portal.inboxes().await.is_empty());
        assert_eq!(channels.snapshot()[0].webhook, None);
        assert!(link.kept(KEPT_AS).unwrap().is_none());
    }

    // ---------------------------------------------------------------- files out

    fn uploads() -> String {
        format!("POST /{PHONE}/media")
    }

    fn sends() -> String {
        format!("POST /{PHONE}/messages")
    }

    /// A rig whose Graph takes an upload and answers with [`MEDIA`] as its id.
    async fn upload_rig() -> Rig {
        let rig = rig().await;
        rig.graph.reply(&uploads(), 200, json!({ "id": MEDIA }));
        rig
    }

    fn pdf(caption: Option<&'static str>) -> FileOut<'static> {
        FileOut { name: "report.pdf", mime: "application/pdf", bytes: b"%PDF-1.7\r\nbody", caption }
    }

    /// The boundary and the body of the upload, which was call number `at`.
    fn uploaded(rig: &Rig, at: usize) -> (String, String) {
        let calls = rig.graph.calls.lock().unwrap();
        let call = &calls[at];
        assert_eq!((call.method.as_str(), call.path.as_str(), call.query.as_str()), ("POST", format!("/{PHONE}/media").as_str(), ""));
        assert_eq!(call.authorization, format!("Bearer {ACCESS}"));
        (call.kind.strip_prefix("multipart/form-data; boundary=").unwrap().to_owned(), String::from_utf8(call.raw.clone()).unwrap())
    }

    #[tokio::test]
    async fn send_file_uploads_the_file_then_sends_it_as_a_document_with_its_name_and_caption() {
        let rig = upload_rig().await;
        assert!(rig.whatsapp.sends_files() && !rig.whatsapp.edits());
        assert_eq!(rig.whatsapp.send_file(&creds(), "16505551234", pdf(Some("as asked"))).await, Ok(()));
        let (boundary, body) = uploaded(&rig, 0);
        assert!(boundary.len() >= 32 && boundary.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'), "{boundary}");
        let expected = format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"messaging_product\"\r\n\r\nwhatsapp\r\n\
             --{boundary}\r\nContent-Disposition: form-data; name=\"type\"\r\n\r\napplication/pdf\r\n\
             --{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"report.pdf\"\r\nContent-Type: application/pdf\r\n\r\n\
             %PDF-1.7\r\nbody\r\n--{boundary}--\r\n"
        );
        assert_eq!(body, expected);
        let calls = rig.graph.calls.lock().unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!((calls[1].method.as_str(), calls[1].path.as_str(), calls[1].query.as_str()), ("POST", format!("/{PHONE}/messages").as_str(), ""));
        assert_eq!(calls[1].authorization, format!("Bearer {ACCESS}"));
        assert_eq!(
            calls[1].body,
            json!({
                "messaging_product": "whatsapp",
                "to": "16505551234",
                "type": "document",
                "document": { "id": MEDIA, "filename": "report.pdf", "caption": "as asked" },
            })
        );
    }

    /// A picture goes as an `image` message, which has no file name; text of any kind is uploaded as the one
    /// kind of text WhatsApp takes, under its own name; a caption is at most what WhatsApp shows.
    #[tokio::test]
    async fn a_picture_is_an_image_message_and_any_text_is_uploaded_as_plain_text() {
        let rig = upload_rig().await;
        let long = "é".repeat(3000);
        let picture = FileOut { name: "chart.png", mime: "image/png", bytes: &[0x89, b'P', b'N', b'G', 0, 255], caption: Some(&long) };
        assert_eq!(rig.whatsapp.send_file(&creds(), "16505551234", picture).await, Ok(()));
        let notes = FileOut { name: "notes.md", mime: "Text/Markdown", bytes: b"# notes", caption: Some("") };
        assert_eq!(rig.whatsapp.send_file(&creds(), "16505551234", notes).await, Ok(()));
        let calls = rig.graph.calls.lock().unwrap();
        assert!(calls[0].raw.windows(10).any(|w| w == b"\r\n\r\n\x89PNG\0\xff"), "the bytes are sent as they are");
        assert!(String::from_utf8_lossy(&calls[0].raw).contains("name=\"type\"\r\n\r\nimage/png\r\n"));
        assert_eq!(
            calls[1].body,
            json!({ "messaging_product": "whatsapp", "to": "16505551234", "type": "image", "image": { "id": MEDIA, "caption": "é".repeat(1024) } })
        );
        let upload = String::from_utf8(calls[2].raw.clone()).unwrap();
        assert!(upload.contains("name=\"type\"\r\n\r\ntext/plain\r\n"), "{upload}");
        assert!(upload.contains("filename=\"notes.md\"\r\nContent-Type: text/plain\r\n\r\n# notes\r\n"), "{upload}");
        assert_eq!(
            calls[3].body,
            json!({ "messaging_product": "whatsapp", "to": "16505551234", "type": "document", "document": { "id": MEDIA, "filename": "notes.md" } })
        );
    }

    /// The name and type came from a run: neither can add a header or a part of its own, or name a folder.
    #[tokio::test]
    async fn a_file_name_or_type_cannot_reshape_the_upload() {
        let rig = upload_rig().await;
        let file = FileOut { name: "../a\"\r\nX-Evil: 1\r\n\r\n\\b\u{202e}.txt", mime: "text/plain\r\nX-Evil: 2", bytes: b"x", caption: None };
        assert_eq!(rig.whatsapp.send_file(&creds(), "16505551234", file).await, Ok(()));
        let (boundary, body) = uploaded(&rig, 0);
        assert!(!body.contains("\nX-Evil"), "{body}");
        assert!(body.contains("name=\"type\"\r\n\r\napplication/octet-stream\r\n"), "{body}");
        assert!(body.contains("filename=\".._a___X-Evil: 1_____b_.txt\"\r\nContent-Type: application/octet-stream\r\n\r\nx\r\n"), "{body}");
        assert_eq!(body.matches(&format!("--{boundary}")).count(), 4, "three parts and the end");
        let calls = rig.graph.calls.lock().unwrap();
        assert_eq!(calls[1].body["document"], json!({ "id": MEDIA, "filename": ".._a___X-Evil: 1_____b_.txt" }));
    }

    #[tokio::test]
    async fn a_file_too_large_for_whatsapp_is_refused_before_anything_is_uploaded() {
        let rig = upload_rig().await;
        let file = |mime, bytes| FileOut { name: "big", mime, bytes, caption: None };
        let too_large = |max: u64| ChannelError::Transient(format!("the WhatsApp file is larger than {max} bytes"));
        // Never written to, so it takes no memory to speak of.
        let bytes = vec![0u8; MAX_DOCUMENT_OUT_BYTES as usize + 1];
        let picture = &bytes[..MAX_IMAGE_OUT_BYTES as usize + 1];
        assert_eq!(rig.whatsapp.send_file(&creds(), "16505551234", file("application/pdf", &bytes)).await, Err(too_large(MAX_DOCUMENT_OUT_BYTES)));
        assert_eq!(rig.whatsapp.send_file(&creds(), "16505551234", file("image/png", picture)).await, Err(too_large(MAX_IMAGE_OUT_BYTES)));
        assert_eq!(rig.graph.calls(), 0);
        // One byte fewer is a picture that is sent, and what is too large for a picture is not for a document:
        // it is the stand-in, which takes far less, that refuses them or hangs up.
        for (mime, bytes) in [("image/png", &picture[1..]), ("application/pdf", picture)] {
            let error = rig.whatsapp.send_file(&creds(), "16505551234", file(mime, bytes)).await.unwrap_err();
            assert!(matches!(&error, ChannelError::Transient(why) if why.starts_with("WhatsApp file upload ")), "{mime}: {error:?}");
        }
    }

    #[tokio::test]
    async fn a_refused_or_slowed_upload_is_mapped_keeps_the_secrets_out_and_sends_no_message() {
        let rig = upload_rig().await;
        let send = || async { rig.whatsapp.send_file(&creds(), "16505551234", pdf(None)).await.unwrap_err() };
        let limited = |seconds| ChannelError::RateLimited { retry_after: Duration::from_secs(seconds) };
        let echo = format!("Param file must be a file with one of these types, not {ACCESS} or {APP_SECRET}");
        rig.graph.reply(&uploads(), 400, graph_error(100, &echo));
        assert_eq!(
            send().await,
            ChannelError::Transient(
                "WhatsApp file upload failed (HTTP 400, code 100): Param file must be a file with one of these types, not [token] or [secret]".into()
            )
        );
        rig.graph.reply(&uploads(), 401, graph_error(190, "Error validating access token"));
        assert_eq!(send().await, ChannelError::Unauthorized);
        rig.graph.reply(&uploads(), 400, graph_error(4, "Application request limit reached"));
        assert_eq!(send().await, limited(60));
        rig.graph.reply_after(&uploads(), 429, json!({}), "17");
        assert_eq!(send().await, limited(17));
        rig.graph.reply(&uploads(), 413, json!("too large"));
        assert_eq!(send().await, ChannelError::Transient("WhatsApp file upload failed (HTTP 413, code 0): unexpected response".into()));
        // An answer with no usable id.
        for reply in [json!({}), json!({ "id": 7 }), json!({ "id": "" }), json!({ "id": "1\",\"link\":\"https://evil.example" })] {
            rig.graph.reply(&uploads(), 200, reply.clone());
            assert_eq!(send().await, ChannelError::Transient("WhatsApp file upload returned an unexpected result".into()), "{reply}");
        }
        assert!(rig.graph.calls.lock().unwrap().iter().all(|call| call.path.ends_with("/media")), "a file that was not uploaded was sent");
        // A credential with a field missing asks nothing.
        let asked = rig.graph.calls();
        assert_eq!(rig.whatsapp.send_file(&json!({ "accessToken": ACCESS }).to_string(), "16505551234", pdf(None)).await, Err(ChannelError::Unauthorized));
        assert_eq!(rig.graph.calls(), asked);
        // Nothing listening.
        let nowhere = WhatsApp::with("http://127.0.0.1:1", rig.home.clone(), 150, NEVER);
        let error = nowhere.send_file(&creds(), "16505551234", pdf(None)).await.unwrap_err();
        for rendered in [error.to_string(), format!("{error:?}")] {
            assert!(!rendered.contains(ACCESS) && !rendered.contains(APP_SECRET) && !rendered.contains("127.0.0.1"), "{rendered}");
        }
    }

    /// The upload is taken at any time; it is the message that WhatsApp refuses after 24 hours.
    #[tokio::test]
    async fn a_file_for_someone_who_last_wrote_over_a_day_ago_says_so() {
        let rig = upload_rig().await;
        rig.graph.reply(&sends(), 400, graph_error(131047, "Re-engagement message"));
        assert_eq!(rig.whatsapp.send_file(&creds(), "16505551234", pdf(None)).await, Err(ChannelError::Transient(OUTSIDE_WINDOW.into())));
        rig.graph.reply(&sends(), 400, graph_error(131053, &format!("Media upload error for {ACCESS}")));
        assert_eq!(
            rig.whatsapp.send_file(&creds(), "16505551234", pdf(None)).await,
            Err(ChannelError::Transient("WhatsApp send failed (HTTP 400, code 131053): Media upload error for [token]".into()))
        );
        rig.graph.reply(&sends(), 400, graph_error(131056, "pair rate limit hit"));
        assert_eq!(rig.whatsapp.send_file(&creds(), "16505551234", pdf(None)).await, Err(ChannelError::RateLimited { retry_after: Duration::from_secs(30) }));
    }
}
