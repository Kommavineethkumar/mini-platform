//! SPIKE ONLY (Task 16 measurements). Plays the client side of a remote environment without a native window:
//! adds an environment from a pairing link on a throwaway profile, opens it, and prints the local endpoint's URL
//! and window token as one JSON line, so `tools/spike/client-transport/real.mjs` can point Chrome at the same
//! endpoint a desktop window loads. Everything between that endpoint and the server is the built transport.
//! Runs until stdin closes.
//!
//!   cargo run --release -p mini-host --example env_window -- <profile-dir> <pairing-link>

use std::{path::PathBuf, sync::Arc};

use mini_host::environments::Manager;
use mini_seal::osstore::KeyFileStore;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let mut args = std::env::args().skip(1);
    let (Some(profile), Some(link)) = (args.next(), args.next()) else {
        anyhow::bail!("usage: env_window <profile-dir> <pairing-link>");
    };
    let profile = PathBuf::from(profile);
    std::fs::create_dir_all(&profile)?;
    let manager = Manager::new(&profile, Arc::new(KeyFileStore::new(profile.join("keys"))));
    let added = manager.add(&link, "Spike server").await.map_err(|e| anyhow::anyhow!("add: {e:?}"))?;
    let opened = manager.open(&added.env.id).await.map_err(|e| anyhow::anyhow!("open: {e:?}"))?;
    println!("{}", serde_json::json!({ "url": opened.url, "token": opened.window_token, "id": added.env.id }));
    tokio::task::spawn_blocking(|| std::io::copy(&mut std::io::stdin(), &mut std::io::sink())).await??;
    manager.remove(&added.env.id).await?;
    Ok(())
}
