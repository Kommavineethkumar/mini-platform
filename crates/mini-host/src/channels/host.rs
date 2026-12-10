//! What an adapter may be built with when its platform needs more of the host than a credential: the portal
//! the person is signed in to, and a place in the OS keystore for what the adapter itself must keep.
//!
//! The engine is built before the host's state exists, so the state is attached later ([`Host::attach`], from
//! `channels::spawn`). Until then the portal cannot be called; who is signed in is read from the store and is
//! known from the start.
use super::secret::Secrets;
use crate::{
    portal::{self, PortalResponse},
    state::{HostState, S},
};
use mini_contract::{MiniError, MiniResult};
use mini_seal::osstore::OsKeyStore;
use mini_store::Store;
use serde_json::Value;
use std::{
    path::Path,
    sync::{Arc, Mutex, OnceLock, Weak},
};
use zeroize::Zeroizing;

pub struct Host {
    store: Arc<Store>,
    secrets: Secrets,
    /// Weak: the state owns the engine, which owns the adapters, which hold this.
    state: OnceLock<Weak<HostState>>,
    /// The signed-in accounts as of an account revision of the store, so a listing costs no query.
    accounts: Mutex<Option<(u64, Vec<String>)>>,
}

impl Host {
    pub fn new(profile: &Path, store: &Arc<Store>, keystore: Arc<dyn OsKeyStore>) -> anyhow::Result<Self> {
        let secrets = Secrets::new(profile, keystore)?;
        Ok(Self { store: store.clone(), secrets, state: OnceLock::new(), accounts: Mutex::new(None) })
    }

    /// The host is running: portal calls work from here on.
    pub(crate) fn attach(&self, state: &S) {
        let _ = self.state.set(Arc::downgrade(state));
    }

    /// Ids of the portal accounts this Mini is signed in to. No network, and a store query only
    /// when an account changed since the last call.
    pub(crate) fn accounts(&self) -> Vec<String> {
        let revision = self.store.account_revision();
        let mut cached = super::lock(&self.accounts);
        match &*cached {
            Some((at, ids)) if *at == revision => ids.clone(),
            _ => {
                let Ok(rows) = self.store.account_list() else {
                    return Vec::new();
                };
                let ids: Vec<String> =
                    rows.into_iter().filter(|row| row.token_item.is_some() && row.status != "signed_out").map(|row| row.id).collect();
                *cached = Some((revision, ids.clone()));
                ids
            }
        }
    }

    /// One authenticated call to `account`'s portal (`portal::call`): `path` is under `/portal/v1`.
    pub(crate) async fn portal(&self, account: &str, method: &str, path: &str, body: Option<Value>) -> MiniResult<PortalResponse> {
        let state = self.state.get().and_then(Weak::upgrade).ok_or_else(|| MiniError::internal("Mini is still starting."))?;
        let account = portal::account(&state, account)?;
        let body = match body {
            Some(body) => Some((serde_json::to_vec(&body).map_err(|e| MiniError::internal(e.to_string()))?, "application/json".to_owned())),
            None => None,
        };
        portal::call(&state, &account, method, path, body).await
    }

    /// What was kept under `name` in the OS keystore, as `secret::Secrets` keeps a credential. Blocking.
    pub(crate) fn kept(&self, name: &str) -> anyhow::Result<Option<Zeroizing<String>>> {
        self.secrets.load(&self.store, name)
    }

    /// Keep `secret` under `name` in the OS keystore, or remove what is there. Blocking.
    pub(crate) fn keep(&self, name: &str, secret: Option<&str>) -> anyhow::Result<()> {
        self.secrets.save(&self.store, name, secret)
    }
}
