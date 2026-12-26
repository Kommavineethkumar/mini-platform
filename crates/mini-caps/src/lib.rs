//! Capability providers. Owner: capabilities agent. Implements `mini_contract::Capability`.
//!
//! `default_capabilities()` returns every provider in this crate; the host registers them by `id()`.
pub use mini_contract;

mod roots;
mod sandbox;
mod util;

pub use listen::stop_owned_by as stop_owned_listeners;
pub use process::{holds_commands_in, kill_owned_by as kill_owned_processes, running_owned_by as running_owned_processes};
pub use roots::{file_within, grants_workspace, workspace_root};
pub use sandbox::{can_hold, end_held, hold, too_much, Held, Opens};

pub mod agent_cli;
pub mod agent_status;
pub mod condense;
pub mod confine;
pub mod runtimes;
mod docs;
pub mod fg_proc;
pub mod fs;
pub mod git;
pub mod keep;
pub mod kv;
pub mod listen;
pub mod model;
pub mod net;
pub mod notify;
pub mod notify_live;
pub mod process;
pub mod pty;
#[cfg(unix)]
pub mod pty_host;
#[cfg(unix)]
pub mod pty_remote;
pub mod pty_stream;
pub mod pty_transcript;
mod repo_head;
pub mod shell_integration;
pub mod speech;
pub mod vault;
pub mod totp;
pub mod translate;
mod vault_cap;
mod vault_health;
mod vault_codes;
mod vault_edit;
mod vault_kept;
mod vault_order;
mod veil;
pub mod web_pdf;

use mini_contract::Capability;
use std::sync::Arc;

/// All capabilities implemented here: `storage.kv`, `host.fs`, `host.git`, `host.pty`, `host.process`, `net.fetch`,
/// `vault`, `model`, `condense`, `notify`, `speech`, `web.pdf` and `net.listen`. (`host.webview` lives in `mini-desktop`.)
pub fn default_capabilities() -> Vec<Arc<dyn Capability>> {
    // `condense` shortens text through the same model capability (one provider choice, one set of run limits).
    let model = Arc::new(model::ModelCap::default());
    vec![
        Arc::new(kv::KvCap),
        Arc::new(docs::DocsCap),
        Arc::new(fs::FsCap),
        Arc::new(git::GitCap),
        Arc::new(pty::PtyCap),
        Arc::new(process::ProcessCap::default()),
        Arc::new(net::NetCap),
        Arc::new(listen::ListenCap),
        Arc::new(vault_cap::VaultCap),
        model.clone(),
        Arc::new(condense::CondenseCap::new(model)),
        Arc::new(notify::NotifyCap),
        Arc::new(speech::SpeechCap::default()),
        Arc::new(web_pdf::WebPdfCap),
    ]
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod testutil;
