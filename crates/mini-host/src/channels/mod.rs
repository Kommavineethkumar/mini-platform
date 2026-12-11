//! Channels: talk to Mini's agent from a messaging app.
//! Design: docs/superpowers/specs/2026-12-10-channels-design.md
//!
//! [`Channels`] is the engine object in `HostState`: the adapters, each channel's saved state and pairing,
//! and what Settings and apps may do with them. [`spawn`] starts one poll loop per adapter (bridge.rs),
//! which turns inbound chat messages into agent runs.

pub mod adapter;
pub mod bridge;
pub mod host;
pub mod pairing;
pub mod routes;
pub mod secret;
pub mod state;
pub mod text;

// The platforms, one file each. Adding one is two lines in this file: its `mod` line here and its line in
// [`shipped`] below. Each platform has its own place, with a line between, so people adding platforms at
// the same time do not edit the same lines: put yours where its name is.

pub mod discord;

pub mod imessage;

pub mod slack;

pub mod telegram;

pub mod whatsapp;

use crate::state::S;
use adapter::{ChannelAdapter, ChannelError, CredentialField};
use mini_contract::{now_ms, ErrorCode, Event, MiniError, MiniResult};
use mini_seal::osstore::OsKeyStore;
use mini_store::Store;
use pairing::{Minted, Pairing};
pub use routes::router;
use secret::Secrets;
use serde::Serialize;
use serde_json::json;
use state::{Account, AccountState, ChannelState, MAX_ACCOUNTS};
use std::{
    collections::HashMap,
    path::Path,
    sync::{
        atomic::{AtomicI64, Ordering},
        Arc, Mutex, MutexGuard,
    },
};
use tokio::sync::{broadcast, watch};
use zeroize::Zeroizing;

/// Emitted after every change to a channel, with `{ id }` and nothing else.
pub const CHANGED_EVENT: &str = "channels.changed";
/// A pending account the owner has not connected this long after its code was accepted is dropped: the same
/// window the code itself had.
pub(crate) const PENDING_TTL_MS: i64 = pairing::CODE_TTL.as_millis() as i64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RunState {
    /// Turned off, no credential saved, or unavailable on this computer.
    Off,
    /// Turned on; the bot has not answered yet.
    Connecting,
    On,
    /// Stopped until it is reconfigured; `Snapshot::error` says why.
    Error,
}

/// What Settings shows for one channel. Never holds a credential's value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    pub id: String,
    pub name: String,
    pub state: RunState,
    pub error: Option<String>,
    /// Nothing more has to be saved before the channel can be turned on: every credential field is saved,
    /// or the platform has none.
    pub has_token: bool,
    pub enabled: bool,
    /// The fields the owner fills in, in order. Empty for a platform that needs none.
    pub credentials: &'static [CredentialField],
    /// Why the platform cannot run on this computer, if it cannot.
    pub unavailable: Option<String>,
    pub setup_help: &'static str,
    /// What the platform calls an account's id.
    pub account_label: String,
    /// The bot's handle, once the platform has named it.
    pub bot: Option<String>,
    pub accounts: Vec<Account>,
    /// Expiry of the live pairing code, if there is one.
    pub pairing_expires_ms: Option<i64>,
    /// Where a platform that delivers by webhook must be told to send. For the owner only.
    pub webhook: Option<adapter::Webhook>,
}

pub(crate) type Token = Arc<Zeroizing<String>>;

/// The platforms Mini ships, in the order Settings lists them. One line each. `host` is for a platform that
/// needs the portal or a place in the keystore (host.rs); most take nothing.
#[rustfmt::skip]
fn shipped(host: &Arc<host::Host>) -> Vec<Arc<dyn ChannelAdapter>> {
    vec![
        Arc::new(discord::Discord::new()),

        Arc::new(imessage::IMessage::new()),

        Arc::new(slack::Slack::new()),

        Arc::new(telegram::Telegram::new()),

        Arc::new(whatsapp::WhatsApp::new(host.clone())),
    ]
}

pub struct Channels {
    core: Arc<Core>,
    slots: Vec<Arc<Slot>>,
    /// One `configure` or `forget` at a time. Owned by the task that does the work ([`finish`]), so a caller
    /// that goes away does not give the turn up early.
    operation: Arc<tokio::sync::Mutex<()>>,
    /// What the shipped adapters were built with, to be attached to the host's state by [`spawn`].
    host: Option<Arc<host::Host>>,
}

/// What the engine and the bridge's tasks share.
pub(crate) struct Core {
    store: Arc<Store>,
    secrets: Arc<Secrets>,
    /// Ids of changed channels; [`spawn`] turns each into a `channels.changed` event.
    changed: broadcast::Sender<String>,
    /// Milliseconds the engine's clock runs ahead of the host's. Zero; tests move it to make things expire.
    ahead: AtomicI64,
    /// Makes every write of channel state fail, as a full or broken disk would.
    #[cfg(test)]
    fail_saves: std::sync::atomic::AtomicBool,
}

/// One channel: its adapter and everything the host knows about it.
pub(crate) struct Slot {
    pub(crate) adapter: Arc<dyn ChannelAdapter>,
    pub(crate) inner: Mutex<Inner>,
    /// Bumped by `configure` and `forget`: the poll loop drops what it is doing and starts over.
    pub(crate) reload: watch::Sender<u64>,
    /// Held across "serialise the state, write it", so saves land in the order they were taken.
    saving: Mutex<()>,
}

pub(crate) struct Inner {
    pub(crate) state: ChannelState,
    pub(crate) pairing: Pairing,
    pub(crate) run: RunState,
    pub(crate) error: Option<String>,
    pub(crate) bot: Option<String>,
    /// See [`Snapshot::has_token`].
    pub(crate) has_token: bool,
    /// The credential once read from the keystore (the empty text for a platform with none). In memory only.
    token: Option<Token>,
    /// Chats with queued or running work, by chat id.
    pub(crate) chats: HashMap<String, bridge::Chat>,
    /// When each sender was last sent each kind of refusal.
    pub(crate) refused: HashMap<(String, bridge::Refusal), i64>,
}

/// Run `work` as a task of its own and wait for it. It reaches its end even when the caller is dropped
/// part-way (a request that went away), so steps that belong together are never left half done.
async fn finish<T: Send + 'static>(work: impl std::future::Future<Output = MiniResult<T>> + Send + 'static) -> MiniResult<T> {
    tokio::spawn(work).await.unwrap_or_else(|_| Err(MiniError::internal("The channel change did not finish.")))
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn state_key(id: &str) -> String {
    format!("channels.{id}.state")
}

/// What to call the platform's credential in a sentence: its one field ("bot token"), or "credentials".
fn secret_name(adapter: &dyn ChannelAdapter) -> String {
    match adapter.credentials() {
        [only] => only.label.to_lowercase(),
        _ => "credentials".to_owned(),
    }
}

/// What Settings shows when the platform refuses the credential.
pub(crate) fn rejected(adapter: &dyn ChannelAdapter) -> String {
    let name = adapter.name();
    match adapter.credentials() {
        [] => format!("{name} refused Mini. Follow its setup steps in Settings, then turn it on again."),
        [only] => format!("{name} rejected the {}. Paste a new one in Settings.", only.label.to_lowercase()),
        _ => format!("{name} rejected the credentials. Save new ones in Settings."),
    }
}

/// `(has_token, token)` for a channel with nothing saved: a platform with no credential fields has all it
/// needs, and its adapter is handed the empty text.
fn nothing_saved(adapter: &dyn ChannelAdapter) -> (bool, Option<Token>) {
    let complete = adapter.credentials().is_empty();
    (complete, complete.then(|| Arc::new(Zeroizing::new(String::new()))))
}

impl Core {
    /// The time, for everything in the engine that expires.
    pub(crate) fn now(&self) -> i64 {
        now_ms().saturating_add(self.ahead.load(Ordering::Relaxed))
    }

    /// Write the channel's state. Blocking.
    fn save(&self, slot: &Slot) -> MiniResult<()> {
        self.save_from(slot, None)
    }

    /// [`save`](Self::save), unless `generation` is given and is no longer the channel's: the caller's work
    /// began before a `configure` or `forget` that has reset the channel since, and what that one saves or
    /// erases (after it moved the generation on, and under the same `saving` lock) is not written over.
    fn save_from(&self, slot: &Slot, generation: Option<u64>) -> MiniResult<()> {
        let _order = lock(&slot.saving);
        if generation.is_some_and(|generation| *slot.reload.borrow() != generation) {
            return Ok(());
        }
        #[cfg(test)]
        if self.fail_saves.load(Ordering::Relaxed) {
            return Err(MiniError::internal("the disk is full"));
        }
        let value = serde_json::to_value(&lock(&slot.inner).state).map_err(|e| MiniError::internal(e.to_string()))?;
        self.store.setting_set(&state_key(slot.adapter.id()), &value)
    }

    /// Delete the channel's saved state. Blocking.
    fn erase(&self, slot: &Slot) -> MiniResult<()> {
        let _order = lock(&slot.saving);
        #[cfg(test)]
        if self.fail_saves.load(Ordering::Relaxed) {
            return Err(MiniError::internal("the disk is full"));
        }
        self.store.setting_delete(&state_key(slot.adapter.id()))
    }

    /// Save the channel's state off the async threads. A failure is logged: the state in memory stays
    /// the truth for this run of the host.
    pub(crate) async fn persist(self: &Arc<Self>, slot: &Arc<Slot>) {
        self.persist_as(slot, None).await;
    }

    /// [`persist`](Self::persist) for work begun under `generation` of the channel: nothing is written if it
    /// was reconfigured or forgotten since ([`save_from`](Self::save_from)).
    pub(crate) async fn persist_from(self: &Arc<Self>, slot: &Arc<Slot>, generation: u64) {
        self.persist_as(slot, Some(generation)).await;
    }

    async fn persist_as(self: &Arc<Self>, slot: &Arc<Slot>, generation: Option<u64>) {
        let (core, slot) = (self.clone(), slot.clone());
        let id = slot.adapter.id();
        match tokio::task::spawn_blocking(move || core.save_from(&slot, generation)).await {
            Ok(Ok(())) => {}
            Ok(Err(e)) => tracing::warn!(channel = id, "could not save channel state: {}", e.message),
            Err(_) => tracing::warn!(channel = id, "could not save channel state"),
        }
    }

    /// Tell listeners the channel changed. Carries the id only.
    pub(crate) fn note(&self, slot: &Slot) {
        let _ = self.changed.send(slot.adapter.id().to_owned());
    }

    /// The credential, read from the keystore the first time and kept in memory after.
    pub(crate) async fn token(self: &Arc<Self>, slot: &Arc<Slot>) -> MiniResult<Option<Token>> {
        {
            let inner = lock(&slot.inner);
            if inner.token.is_some() || !inner.has_token {
                return Ok(inner.token.clone());
            }
        }
        let core = self.clone();
        let id = slot.adapter.id();
        let loaded = tokio::task::spawn_blocking(move || core.secrets.load(&core.store, id))
            .await
            .map_err(|_| MiniError::internal(format!("Cannot read the {}.", secret_name(slot.adapter.as_ref()))))?
            .map_err(|e| MiniError::internal(e.to_string()))?;
        let mut inner = lock(&slot.inner);
        // `forget` or `configure` may have run meanwhile: theirs is the newer word.
        if inner.token.is_none() && inner.has_token {
            inner.token = loaded.map(Arc::new);
        }
        Ok(inner.token.clone())
    }

    /// Record the poll loop's state, and say so when it changed.
    pub(crate) fn set_run(&self, slot: &Slot, run: RunState, error: Option<String>, bot: Option<String>) {
        let changed = {
            let mut inner = lock(&slot.inner);
            let bot = bot.or_else(|| inner.bot.clone());
            let changed = inner.run != run || inner.error != error || inner.bot != bot;
            (inner.run, inner.error, inner.bot) = (run, error, bot);
            changed
        };
        if changed {
            self.note(slot);
        }
    }
}

impl Channels {
    /// The engine with the platforms Mini ships ([`shipped`]).
    pub fn new(profile: &Path, store: &Arc<Store>, keystore: Arc<dyn OsKeyStore>) -> anyhow::Result<Self> {
        let host = Arc::new(host::Host::new(profile, store, keystore.clone())?);
        let mut channels = Self::with_adapters(profile, store, keystore, shipped(&host))?;
        channels.host = Some(host);
        Ok(channels)
    }

    /// The engine over the given adapters (tests pass a fake). Reads each channel's saved state.
    pub fn with_adapters(
        profile: &Path,
        store: &Arc<Store>,
        keystore: Arc<dyn OsKeyStore>,
        adapters: Vec<Arc<dyn ChannelAdapter>>,
    ) -> anyhow::Result<Self> {
        let secrets = Arc::new(Secrets::new(profile, keystore)?);
        let mut slots = Vec::with_capacity(adapters.len());
        for adapter in adapters {
            let id = adapter.id();
            let saved = store.setting_get(&state_key(id)).map_err(|e| anyhow::anyhow!(e.message))?;
            let state: ChannelState = saved.and_then(|value| serde_json::from_value(value).ok()).unwrap_or_default();
            // A platform that cannot run here does not run, whatever was saved (a profile moved from another
            // computer, a permission not yet given). What was saved is kept as it is, `enabled` and the
            // accounts with it, for when it can: the poll loop looks again (`bridge::run`).
            let runs = state.enabled && adapter.unavailable().is_none();
            // The reference `Secrets` keeps in settings (never the secret): present means one is saved.
            let saved = store
                .setting_get(&format!("channels.{id}.credential"))
                .map_err(|e| anyhow::anyhow!(e.message))?
                .is_some_and(|value| value.is_string());
            let (has_token, token) = if saved { (true, None) } else { nothing_saved(adapter.as_ref()) };
            slots.push(Arc::new(Slot {
                adapter,
                inner: Mutex::new(Inner {
                    run: if runs && has_token { RunState::Connecting } else { RunState::Off },
                    state,
                    pairing: Pairing::default(),
                    error: None,
                    bot: None,
                    has_token,
                    token,
                    chats: HashMap::new(),
                    refused: HashMap::new(),
                }),
                reload: watch::channel(0).0,
                saving: Mutex::new(()),
            }));
        }
        let core = Arc::new(Core { store: store.clone(), secrets, changed: broadcast::channel(64).0, ahead: AtomicI64::new(0),
            #[cfg(test)]
            fail_saves: Default::default(),
        });
        Ok(Self { core, slots, operation: Arc::default(), host: None })
    }

    fn slot(&self, id: &str) -> MiniResult<&Arc<Slot>> {
        self.slots.iter().find(|slot| slot.adapter.id() == id).ok_or_else(|| MiniError::not_found("There is no such channel."))
    }

    fn snapshot_of(&self, slot: &Slot) -> Snapshot {
        let now = self.core.now();
        let inner = lock(&slot.inner);
        Snapshot {
            id: slot.adapter.id().to_owned(),
            name: slot.adapter.name().to_owned(),
            state: inner.run,
            error: inner.error.clone(),
            has_token: inner.has_token,
            enabled: inner.state.enabled,
            credentials: slot.adapter.credentials(),
            unavailable: slot.adapter.unavailable(),
            setup_help: slot.adapter.setup_help(),
            account_label: slot.adapter.account_label(),
            bot: inner.bot.clone(),
            // A lapsed pending account is gone as far as anyone can see; the next poll drops it for good.
            accounts: inner.state.accounts.iter().filter(|account| !ChannelState::lapsed(account, now, PENDING_TTL_MS)).cloned().collect(),
            pairing_expires_ms: inner.pairing.live_expiry(now),
            webhook: slot.adapter.webhook(),
        }
    }

    pub fn snapshot(&self) -> Vec<Snapshot> {
        self.slots.iter().map(|slot| self.snapshot_of(slot)).collect()
    }

    /// The credential fields of channel `id`, for whoever packs what the owner sent (`secret::pack`).
    pub fn credentials(&self, id: &str) -> MiniResult<&'static [CredentialField]> {
        Ok(self.slot(id)?.adapter.credentials())
    }

    /// Save a new credential and/or turn the channel on or off, then restart its poll loop.
    ///
    /// `token` is the whole credential as `secret::pack` makes it: the value for a platform with one field,
    /// the packed object for one with several. A platform with no fields takes none.
    ///
    /// A new token for a channel that will be on is checked with the platform first, so a wrong one is
    /// refused here and never saved. A token saved while the channel is off is checked when it is turned on
    /// (the poll loop reports it as `RunState::Error`).
    ///
    /// A platform that cannot run on this computer can only be turned off: it is not turned on and takes no
    /// credential, and the refusal says why.
    pub async fn configure(&self, id: &str, token: Option<String>, enabled: Option<bool>) -> MiniResult<Snapshot> {
        let slot = self.slot(id)?;
        let token = token.map(Zeroizing::new);
        let operation = self.operation.clone().lock_owned().await;
        let (was_enabled, had_token) = {
            let inner = lock(&slot.inner);
            (inner.state.enabled, inner.has_token)
        };
        let on = enabled.unwrap_or(was_enabled);
        let (name, fields) = (slot.adapter.name(), slot.adapter.credentials());
        let what = secret_name(slot.adapter.as_ref());
        if on || token.is_some() {
            if let Some(reason) = slot.adapter.unavailable() {
                return Err(MiniError::invalid(format!("{name} is not available on this computer: {reason}")));
            }
        }
        if on && token.is_none() && !had_token {
            return Err(MiniError::invalid(if fields.len() == 1 { format!("Paste a {what} first.") } else { format!("Save the {what} first.") }));
        }
        // A token other than the one the channel has is another bot. One that cannot be read counts as other.
        let fresh = match &token {
            Some(token) => !self.core.token(slot).await.ok().flatten().is_some_and(|current| current.as_str() == token.as_str()),
            None => false,
        };
        let mut bot = None;
        if let Some(token) = &token {
            if fields.is_empty() {
                return Err(MiniError::invalid(format!("{name} has no credentials to save.")));
            }
            if !secret::fits(fields, token) {
                return Err(MiniError::invalid(if fields.len() == 1 {
                    format!("That does not look like a {what}.")
                } else {
                    format!("Those do not look like {name}'s {what}.")
                }));
            }
            if on {
                bot = Some(slot.adapter.identify(token).await.map(|identity| identity.handle).map_err(|e| match e {
                    ChannelError::Unauthorized => MiniError::invalid(rejected(slot.adapter.as_ref())),
                    _ => MiniError::new(ErrorCode::UpstreamError, format!("Could not reach {name} to check the {what}. Try again.")),
                })?);
            }
        }
        // The save and what follows from it are one step: a credential saved by a call that was then dropped
        // must not be left over the accounts, cursor and pairing code of the bot it replaced.
        let (core, held) = (self.core.clone(), slot.clone());
        finish(async move {
            let (_operation, slot) = (operation, &held);
            if let Some(token) = &token {
                let (core, secret, channel) = (core.clone(), token.clone(), slot.adapter.id());
                tokio::task::spawn_blocking(move || core.secrets.save(&core.store, channel, Some(secret.as_str())))
                    .await
                    .map_err(|_| MiniError::internal(format!("Cannot save the {what}.")))?
                    .map_err(|e| MiniError::internal(e.to_string()))?;
            }
            {
                let mut inner = lock(&slot.inner);
                if let Some(token) = token {
                    inner.token = Some(Arc::new(token));
                    inner.has_token = true;
                    inner.bot = bot;
                    if fresh {
                        // Another bot (any field of the credential changed) is another trust relationship. Nobody paired with this one, so nobody is
                        // connected to it; its updates are numbered on their own, so the old cursor and the ids
                        // already seen mean nothing; and a code minted for the old bot is not one for this.
                        inner.state = ChannelState::default();
                        inner.pairing = Pairing::default();
                        inner.refused.clear();
                        bridge::drop_chats(&mut inner);
                    }
                }
                inner.state.enabled = on;
                inner.error = None;
                inner.run = if on { RunState::Connecting } else { RunState::Off };
                // Under the lock, with the change itself: whoever looks at the channel next sees both or
                // neither, so a batch polled before this is never taken for one polled after.
                slot.reload.send_modify(|generation| *generation += 1);
            }
            core.persist(slot).await;
            core.note(slot);
            Ok(())
        })
        .await?;
        Ok(self.snapshot_of(slot))
    }

    /// Remove the channel's token, accounts and conversations, and stop its poll loop.
    ///
    /// The channel is stopped first, in memory, which cannot fail: whatever happens next, the poll loop no
    /// longer holds the token and nobody is connected. Then the token and the saved state are removed, each
    /// tried whatever became of the other, and a failure of either is the result: `forget` never says a
    /// token is gone that is still in the keystore. Forgetting again finishes what failed.
    /// Last the adapter gives up what it keeps elsewhere for the channel ([`ChannelAdapter::forget`]).
    ///
    /// All of it runs to the end once begun, whether or not the caller waits ([`finish`]): a channel stopped
    /// in memory with its accounts still saved would come back with them at the next start.
    pub async fn forget(&self, id: &str) -> MiniResult<()> {
        let slot = self.slot(id)?.clone();
        let operation = self.operation.clone().lock_owned().await;
        let core = self.core.clone();
        finish(async move {
            let _operation = operation;
            {
                let mut inner = lock(&slot.inner);
                inner.state = ChannelState::default();
                inner.pairing = Pairing::default();
                (inner.run, inner.error, inner.bot) = (RunState::Off, None, None);
                (inner.has_token, inner.token) = nothing_saved(slot.adapter.as_ref());
                inner.refused.clear();
                bridge::drop_chats(&mut inner);
                // Under the lock, as in `configure`.
                slot.reload.send_modify(|generation| *generation += 1);
            }
            core.note(&slot);
            let (keys, channel) = (core.clone(), slot.adapter.id());
            let token = tokio::task::spawn_blocking(move || keys.secrets.save(&keys.store, channel, None))
                .await
                .map_err(|_| MiniError::internal(format!("Cannot remove the {}.", secret_name(slot.adapter.as_ref()))))
                .and_then(|removed| removed.map_err(|e| MiniError::internal(e.to_string())));
            let (core, saved) = (core.clone(), slot.clone());
            let state = tokio::task::spawn_blocking(move || core.erase(&saved))
                .await
                .map_err(|_| MiniError::internal("Cannot remove the channel's saved state."))
                .and_then(|erased| erased);
            // Last, and whatever became of the rest: what the adapter keeps outside this computer.
            let released = slot.adapter.forget().await.map_err(|_| {
                MiniError::new(ErrorCode::UpstreamError, format!("Could not finish forgetting {}. Try again.", slot.adapter.name()))
            });
            token.and(state).and(released)
        })
        .await
    }

    /// Mint the channel's one live pairing code, replacing any earlier one. Its text exists only in the result.
    pub fn mint_code(&self, id: &str) -> MiniResult<Minted> {
        let slot = self.slot(id)?;
        if let Some(reason) = slot.adapter.unavailable() {
            return Err(MiniError::invalid(format!("{} is not available on this computer: {reason}", slot.adapter.name())));
        }
        let minted = {
            let mut inner = lock(&slot.inner);
            if !(inner.state.enabled && inner.has_token) {
                return Err(MiniError::invalid(format!("Turn on {} before pairing an account.", slot.adapter.name())));
            }
            let now = self.core.now();
            // Lapsed pending accounts hold no place.
            inner.state.expire_pending(now, PENDING_TTL_MS);
            if inner.state.accounts.len() >= MAX_ACCOUNTS {
                return Err(MiniError::new(
                    ErrorCode::Conflict,
                    format!("A channel has at most {MAX_ACCOUNTS} accounts. Disconnect one first."),
                ));
            }
            inner.pairing.mint(now)
        };
        self.core.note(slot);
        Ok(minted)
    }

    /// The owner pressed Connect: a pending account becomes connected.
    pub fn connect_account(&self, id: &str, account_id: &str) -> MiniResult<()> {
        let slot = self.slot(id)?;
        let connected = {
            let mut inner = lock(&slot.inner);
            // Connect is for an account whose code was accepted within the window, whether or not a poll has
            // come back since to drop the ones that lapsed.
            inner.state.expire_pending(self.core.now(), PENDING_TTL_MS);
            inner.state.connect(account_id)
        };
        if !connected {
            return Err(MiniError::not_found("There is no such account."));
        }
        if let Err(e) = self.core.save(slot) {
            // Not saved is not connected: the caller is told it failed, so the account must not go on as
            // connected for the rest of this run and then be pending again at the next.
            if let Some(account) = lock(&slot.inner).state.accounts.iter_mut().find(|account| account.id == account_id) {
                account.state = AccountState::Pending;
            }
            return Err(e);
        }
        self.core.note(slot);
        Ok(())
    }

    /// Disconnect or decline an account. Its conversation and anything it has queued go with it.
    pub fn remove_account(&self, id: &str, account_id: &str) -> MiniResult<()> {
        let slot = self.slot(id)?;
        let (at, account, conversation) = {
            let mut inner = lock(&slot.inner);
            let Some(at) = inner.state.accounts.iter().position(|account| account.id == account_id) else {
                return Err(MiniError::not_found("There is no such account."));
            };
            let account = inner.state.accounts[at].clone();
            let conversation = inner.state.conversations.get(&account.chat_id).cloned();
            inner.state.remove(account_id);
            bridge::drop_chat(&mut inner, &account.chat_id);
            (at, account, conversation)
        };
        if let Err(e) = self.core.save(slot) {
            // Not saved is not removed: the account would be back at the next start with nobody told. It is
            // put back as it was, so what Settings shows is what is on disk, and the error says to try again.
            // (What it had queued stays dropped.)
            let mut inner = lock(&slot.inner);
            if let Some(conversation) = conversation {
                inner.state.conversations.insert(account.chat_id.clone(), conversation);
            }
            let at = at.min(inner.state.accounts.len());
            inner.state.accounts.insert(at, account);
            return Err(e);
        }
        self.core.note(slot);
        Ok(())
    }

    /// Send `text` to every connected account of channel `id`, or of every channel that is on. Returns
    /// how many accounts it reached; an error only when it reached none and a send failed.
    ///
    /// `prefix` starts every message the text is sent as: empty for the person's own words, the line naming
    /// the app for an app's (`bridge::deliver`).
    pub async fn send_to_owner(&self, id: Option<&str>, prefix: &str, text: &str) -> MiniResult<usize> {
        let slots = match id {
            Some(id) => vec![self.slot(id)?.clone()],
            None => self.slots.clone(),
        };
        let (mut sent, mut failure) = (0, None);
        for slot in &slots {
            // On, and its platform cannot run here now: nothing is sent, as for a channel that is off.
            if slot.adapter.unavailable().is_some() {
                continue;
            }
            let chats: Vec<String> = {
                let inner = lock(&slot.inner);
                let connected = inner.state.accounts.iter().filter(|account| account.state == AccountState::Connected);
                if inner.state.enabled { connected.map(|account| account.chat_id.clone()).collect() } else { Vec::new() }
            };
            if chats.is_empty() {
                continue;
            }
            let Some(token) = self.core.token(slot).await? else {
                continue;
            };
            for chat in &chats {
                match bridge::deliver(slot.adapter.as_ref(), &token, chat, prefix, text).await {
                    Ok(()) => sent += 1,
                    Err(e) => failure = Some(e),
                }
            }
        }
        match failure {
            Some(e) if sent == 0 => Err(MiniError::new(ErrorCode::UpstreamError, format!("Could not send the message: {e}"))),
            _ => Ok(sent),
        }
    }
}

/// Start the channels: one poll loop per adapter, each idle until its channel is on and has a token, and
/// the task that turns change notes into `channels.changed` events. All end when `stop` fires.
pub(crate) fn spawn(state: S, stop: watch::Receiver<bool>) {
    let channels = state.channels.clone();
    if let Some(host) = &channels.host {
        host.attach(&state);
    }
    // Subscribed before any loop starts, so no change goes unheard.
    let mut changed = channels.core.changed.subscribe();
    let runner: Arc<dyn bridge::Runner> = Arc::new(bridge::HostRunner::new(state.clone()));
    for slot in &channels.slots {
        tokio::spawn(bridge::run(bridge::Link::new(channels.core.clone(), slot.clone(), runner.clone(), stop.clone())));
    }
    let mut stop = stop;
    tokio::spawn(async move {
        loop {
            tokio::select! {
                biased;
                _ = stop.changed() => break,
                note = changed.recv() => match note {
                    Ok(id) => state.emit(Event::new(CHANGED_EVENT, json!({ "id": id }))),
                    // Missed notes say the same thing as the next one: look again.
                    Err(broadcast::error::RecvError::Lagged(_)) => {}
                    Err(broadcast::error::RecvError::Closed) => break,
                },
            }
        }
    });
}

#[cfg(test)]
impl Channels {
    pub(crate) fn link(&self, id: &str, runner: Arc<dyn bridge::Runner>, stop: watch::Receiver<bool>) -> bridge::Link {
        bridge::Link::new(self.core.clone(), self.slot(id).unwrap().clone(), runner, stop)
    }

    pub(crate) fn changes(&self) -> broadcast::Receiver<String> {
        self.core.changed.subscribe()
    }

    /// Make every write of channel state fail (or work again).
    pub(crate) fn fail_saves(&self, fail: bool) {
        self.core.fail_saves.store(fail, Ordering::Relaxed);
    }

    /// Move the engine's clock forward.
    pub(crate) fn advance(&self, by: std::time::Duration) {
        self.core.ahead.fetch_add(by.as_millis() as i64, Ordering::Relaxed);
    }
}
