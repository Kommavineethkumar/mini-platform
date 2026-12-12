//! A headless fixture for `tools/e2e/guarded-host-fixture.ts`, not a Mini launch mode.
//! Build with MINI_LOCAL_PACKAGES set to a single trusted local rehearsal catalogue.

use anyhow::{Context, ensure};
use mini_host::HostBuilder;
use mini_seal::osstore::KeyFileStore;
use std::path::PathBuf;

fn profile() -> anyhow::Result<PathBuf> {
    let mut args = std::env::args_os().skip(1);
    let flags: Vec<_> = args.by_ref().take(4).collect();
    ensure!(
        flags.iter().map(|s| s.to_str()).eq([
            Some("serve"),
            Some("--port"),
            Some("0"),
            Some("--profile")
        ]),
        "Expected: rehearsal_host serve --port 0 --profile <private fixture profile>"
    );
    let profile = PathBuf::from(args.next().context("Missing fixture profile")?);
    ensure!(args.next().is_none(), "Unexpected fixture argument");
    let home =
        PathBuf::from(std::env::var_os("HOME").context("Missing fixture HOME")?).canonicalize()?;
    let tmp = std::env::temp_dir().canonicalize()?;
    ensure!(
        home.parent() == Some(&tmp)
            && home
                .file_name()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.starts_with("mini-app-host-reopen-"))
            && profile.canonicalize()? == home.join("profile"),
        "The rehearsal Host needs a new private temporary fixture home and profile"
    );
    Ok(home.join("profile"))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let profile = profile()?;
    ensure!(
        std::env::var("MINI_SHELL_ENV").as_deref() == Ok("0"),
        "Rehearsal Host requires shell environment import to be disabled"
    );
    let mut builder = HostBuilder::new(&profile)
        .os_keystore(KeyFileStore::new(profile.join("keys")))
        .ui_dir(None)
        .port(0)
        .detect_agents(false)
        .capabilities(
            mini_host::default_capabilities()
                .into_iter()
                .filter(|cap| cap.id() == "storage.kv")
                .collect(),
        );
    builder.model_discovery_targets.clear();
    #[cfg(unix)]
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    let running = builder.build()?.serve().await?;
    let shutdown = running.shutdown.clone();
    let stopped = running.wait();
    tokio::pin!(stopped);
    #[cfg(unix)]
    {
        tokio::select! {
            result = &mut stopped => return result,
            _ = term.recv() => {}
            signal = tokio::signal::ctrl_c() => signal?,
        }
    }
    #[cfg(not(unix))]
    {
        tokio::select! {
            result = &mut stopped => return result,
            signal = tokio::signal::ctrl_c() => signal?,
        }
    }
    shutdown.shutdown();
    stopped.await
}
