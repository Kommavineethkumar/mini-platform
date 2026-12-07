//! Capability providers. Owner: capabilities agent. Implements `mini_contract::Capability`.
//!
//! `default_capabilities()` returns every provider in this crate; the host registers them by `id()`.
pub use mini_contract;

mod roots;
mod util;

mod docs;
pub mod fs;
pub mod git;
pub mod kv;
pub mod model;
pub mod net;
pub mod notify;
pub mod process;
pub mod pty;
pub mod pty_stream;
pub mod speech;
pub mod vault;
pub mod totp;
mod vault_cap;

use mini_contract::Capability;
use std::sync::Arc;

/// All capabilities implemented here: `storage.kv`, `host.fs`, `host.git`, `host.pty`, `host.process`, `net.fetch`,
/// `vault`, `model`, `notify` and `speech`. (`host.webview` lives in `mini-desktop`.)
pub fn default_capabilities() -> Vec<Arc<dyn Capability>> {
    vec![
        Arc::new(kv::KvCap),
        Arc::new(docs::DocsCap),
        Arc::new(fs::FsCap),
        Arc::new(git::GitCap),
        Arc::new(pty::PtyCap),
        Arc::new(process::ProcessCap::default()),
        Arc::new(net::NetCap),
        Arc::new(vault_cap::VaultCap),
        Arc::new(model::ModelCap::default()),
        Arc::new(notify::NotifyCap),
        Arc::new(speech::SpeechCap::default()),
    ]
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod testutil;
