use std::{path::PathBuf, sync::Arc};
use anyhow::{bail, Context};
use tokio::signal::unix::{signal, SignalKind};

fn main() -> anyhow::Result<()> {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some("serve") { bail!("serve only"); }
    let mut port = None;
    let mut profile = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--dev" => (),
            "--port" => port = Some(args.next().context("port")?.parse()?),
            "--profile" => profile = Some(PathBuf::from(args.next().context("profile")?)),
            _ => bail!("unknown argument"),
        }
    }
    let home = PathBuf::from(std::env::var_os("HOME").context("fixture home")?);
    let profile = profile.context("fixture profile")?;
    if !profile.starts_with(&home) || !home.starts_with(std::env::temp_dir()) { bail!("not a disposable fixture"); }
    tokio::runtime::Builder::new_multi_thread().enable_all().build()?.block_on(async move {
        let mut stop = signal(SignalKind::terminate())?;
        let host = mini_host::HostBuilder::new(profile)
            .capabilities(mini_host::default_capabilities())
            .worker(Arc::new(mini_runtime::QuickJsExecutor::default()))
            .detect_agents(false).port(port.context("port")?).dev(true).role("server").build()?;
        let running = host.serve().await?;
        println!("Mini host running at {}", running.url());
        let shutdown = running.shutdown.clone();
        let stopped = running.wait();
        tokio::pin!(stopped);
        tokio::select! { result = &mut stopped => return result, _ = stop.recv() => () }
        shutdown.shutdown();
        stopped.await
    })
}
