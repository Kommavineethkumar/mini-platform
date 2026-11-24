//! Remote environments: the Mini desktops this one is the client of.
//!
//! A record per environment lives in the profile (`environments.json`); the device credential that
//! lets this computer reconnect without a pairing code lives only in the OS keystore.

mod cache;
mod client;
mod endpoint;
mod manager;
mod notices;
mod store;

pub use cache::Cache;
pub use client::{LinkClient, LinkState};
pub use endpoint::{BindError, Endpoint, LocalApi, LocalFiles, NoFiles};
pub use manager::{local_name, EnvironmentView, Manager, Opened};
pub use notices::{Gate, RemoteNotice};
pub use store::{keystore_account, parse_pair_link, AddError, Environment, Store, PORTS};
