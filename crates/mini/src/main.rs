//! `mini` — role dispatcher: desktop (default), serve, portal, mcp, call, app.
//!
//! ```text
//! mini serve [--port N] [--profile DIR] [--dev]
//! mini call <action> [json-input] [--as-agent NAME] [--no-wait] [--key KEY] [--profile DIR]
//! mini ask <prompt...|-> [--chat ID] [--mode ask|read|full] [--plan|--review] [--model M] [--max-steps N] [--dry-run] [--json] [--no-wait] [--as-agent NAME] [--profile DIR]
//! mini runs [--limit N] | get <id> | stop|pause|resume <id> | steer <id> <text...>  [--json] [--as-agent NAME] [--profile DIR]
//! mini usage [--limit N] [--days N] [--json] [--as-agent NAME] [--profile DIR]
//! mini chats [--limit N] [--json] [--as-agent NAME] [--profile DIR]
//! mini requests [--json] | requests wait <id> [--timeout SECS] [--json] [--as-agent NAME]  [--profile DIR]
//! mini approve <id> | deny <id>  [--note TEXT] [--json] [--profile DIR]      (the person's; refused with --as-agent)
//! mini skills [list] [--builtin] | get <name|id> | stub <name> | stub --dir DIR [--force]  [--json] [--profile DIR]
//! mini backup --out FILE.minibackup [--no-vault] [--no-pictures] [secret flags] | mini restore FILE.minibackup [--look] [--app ID]... [--newer] [--own-workspace] [secret flags] | mini restore --undo
//! mini app install <file.minipkg> [--scope user|workspace|project] [--yes] [--profile DIR]
//! mini app new <name> [--kind app|plugin|service|pack|extension] [--for HOST] [--surfaces widget,status] [--script] [--id ID] [--title T] [--publisher ID:NAME] [--dir DIR]
//! mini app check [<folder>|<file.minipkg>] [--json]
//! mini app schema [--out FILE|-]
//! mini app pack <built-folder> [--out FILE]
//! mini app dev [<folder>] [--json] [--profile DIR]
//! mini app test [<folder>] [--run COMMAND]
//! mini app sign <file.minipkg> --key FILE [--key-id ID] [--out FILE]
//! mini app publish <file.minipkg> --scope user|public|org:ID|workspace:ID|project:ID [--required] [--account ID] [--profile DIR]
//! mini app publish <file.minipkg> --scope ... --portal URL [--token-file FILE|--token-stdin] [--list-only] [--json]
//! mini completions bash|zsh|fish
//! mini --licenses
//! mini portal [--data DIR] [--listen ADDR] [--public-url URL] [--seed-demo] [--closed] [--federation] [--federation-insecure-local]
//! mini portal setup-code --rotate [--data DIR]
//! mini portal import-bundle DIR --trusted-key HEX --operator EMAIL [--data DIR]
//! mini portal federation-key --rotate | --revoke ID [--data DIR]
//! mini mcp [--name NAME] [--profile DIR] [--compact]
//! mini logs [--tail N] [--path] [--portal]
//! mini --version
//! ```

mod accounts;
mod agentcmd;
mod appdev;
mod appdev_advice;
mod appdev_build;
mod appdev_source;
mod appdev_watch;
mod apppublish;
mod appsign;
mod apptest;
mod apptry;
mod completions;
mod datacmd;
mod doctor;
mod guides;
mod relay;
mod setup;
mod shortcuts;

use anyhow::{anyhow, bail, Context as _, Result};
use lexopt::prelude::*;
use serde_json::{json, Value};
use std::io::{BufRead, IsTerminal, Write};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

const USAGE: &str = "Usage:
  mini doctor [--json] [--egress] [--profile DIR]     check runtime.json, the host, model providers and MCP servers
                                                     (contacts no provider); --egress adds the network targets
  mini setup [<https-address>] [--no-wait] [--profile DIR]  open the Mini on this server in a browser, step by step
  mini relay status|start|stop|test|sessions [--json] [--profile DIR]
  mini relay pair [--scope full|read-only] [--json] [--profile DIR]
  mini relay revoke <id> [--json] [--profile DIR]    manage remote access through the local host
  mini accounts list | disconnect <id> [--profile DIR]  connected accounts, managed on this machine
  mini open <url> | tabs | snapshot | click <ref> | text  browser shortcuts
  mini ask <prompt...|-> [--chat ID] [--mode ask|read|full] [--plan|--review] [--model M]
                         [--max-steps N] [--dry-run] [--json] [--no-wait]
                                                     ask Mini's agent; `-` reads the prompt from stdin
  mini runs [--limit N] [--json]                      list the agent's runs
  mini runs get <id> [--json]
  mini runs stop|pause|resume <id> [--json]
  mini runs steer <id> <text...> [--json]
  mini usage [--limit N] [--days N] [--json]          token totals over the most recent runs
  mini chats [--limit N] [--json]
  mini activity [--limit N] [--changes] [--json]      the activity log; --changes keeps the actions that changed something
  mini requests [--json]                              requests waiting for your decision
  mini requests wait <id> [--timeout SECS] [--json]   wait for the decision on one request
                                                     these take --profile DIR. Add --as-agent NAME to act as an
                                                     external agent, so your agent mode, rules and approvals apply
                                                     (not on activity, skills or the requests list). Exit status:
                                                     0 done, 1 error, 2 waiting for your approval in Mini
  mini approve <id> [--note TEXT] [--json]            allow once an action another program asked to run
  mini deny <id> [--note TEXT] [--json]               say no to a waiting request. Both are yours alone and are
                                                     refused with --as-agent; a longer yes is given in Mini
  mini skills [list] [--builtin] [--json]             skills in Mini; --builtin lists the guides inside this program
  mini skills get <name|id> [--json]                  print a built-in guide (no host needed) or a skill in Mini
  mini skills stub <name> | --dir DIR [--force] [--json]
                                                     print a guide's pointer file, or write DIR/<name>/SKILL.md for
                                                     every guide (DIR is another agent's skills folder, for example
                                                     ~/.claude/skills or ~/.agents/skills)
  mini repl [--profile DIR]                           interactive or scripted commands
  mini serve [--port N] [--profile DIR] [--dev]       run the host headless on 127.0.0.1
  mini call <action> [json-input] [--as-agent NAME] [--no-wait] [--key KEY]
                                                     invoke an action on the running host. With --key KEY (your own
                                                     retry key, up to 200 characters), repeating the command after a
                                                     lost answer does not run an action that changes something twice
  mini export --out FILE [--profile DIR]            save your own data, decrypted by the running host after you approve it in Mini
  mini backup --out FILE.minibackup [--no-vault] [--no-pictures] [--passphrase-stdin|--passphrase-file F|--recovery-key-stdin|--recovery-key-file F] [--force] [--profile DIR]
                                                     save an encrypted backup of your data (approve it in Mini; asks for a passphrase)
  mini backup --status [--profile DIR]              how the automatic backups are doing (set them up in Mini's Settings)
  mini restore FILE.minibackup [--look] [--app ID]... [--newer] [--own-workspace] [--without-undo] [--passphrase-stdin|--passphrase-file F|--recovery-key-stdin|--recovery-key-file F] [--profile DIR]
                                                     add a backup's data to this computer (approve it in Mini). What is here
                                                     stays; with --newer, the newer copy wins where the two differ. --look
                                                     only shows what is inside, --app takes one app's data (more than one is
                                                     fine), --without-undo goes on when the restore is too large to take back
  mini restore --undo [--profile DIR]                take back the last restore (within 30 days; later changes stay)
  mini app install <file.minipkg> [--scope user|workspace|project] [--yes] [--sha256 HASH]
  mini app new <name> [--kind app|plugin|service|pack|extension] [--start list] [--for HOST-APP-ID] [--point ID] [--surfaces widget,status] [--script]
                      [--pack-type language|theme|skills] [--id ID] [--title T] [--publisher ID:NAME] [--dir DIR] [--sdk DIR]
                                                     scaffold a new app, add-on (plugin), service, pack or browser extension.
                                                     --start list: a list to add to, search, edit and tick off, with a widget
                                                     and launcher commands, to change into your own app
  mini app check [<folder>|<file.minipkg>] [--json] check a package the way an install would (same errors); exit 1 on error
  mini app schema [--out FILE|-]                     write the manifest JSON Schema (default manifest.schema.json) for editors
  mini app pack <built-folder> [--out FILE]          zip a built app into a .minipkg
  mini app dev [<folder>] [--git URL] [--ref BRANCH-OR-TAG] [--build CMD] [--patch FILE-OR-SHA256] [--dev-key PEM] [--json] [--profile DIR]
                                                     clone into a new folder or watch an existing build on a --dev host
  mini app test [<folder>] [--run COMMAND]           run that check, then the app's own tests (the test script in its
                                                     package.json, or COMMAND); exit 1 when either fails
  mini app sign <file.minipkg> --key FILE [--key-id ID] [--out FILE]
                                                     add your signature (signature.json) to a package. FILE holds an Ed25519
                                                     private key in PEM form and is never printed. Mini does not check
                                                     signatures when a package is installed yet
  mini app publish <file.minipkg> --scope user|public|org:ID|workspace:ID|project:ID [--required] [--account ID]
                                                     publish through the running Mini, with the portal account you are signed
                                                     in to. The portal lists it at once or keeps it for an approver; the
                                                     command says which. --required makes it required in an org or workspace
  mini app publish <file.minipkg> --scope ... --portal URL [--token-file FILE|--token-stdin] [--list-only] [--json]
                                                     publish straight to a portal, for scripts. The sign-in token comes from
                                                     the file, standard input or MINI_PORTAL_TOKEN, never from an argument.
                                                     --list-only lists a version the portal already has in one more scope
  mini skill install [DIR] [--force]                 write the agent skill for building Mini apps to DIR/.claude/skills/mini-app (default: this folder)
  mini portal [--data DIR] [--listen ADDR] [--public-url URL] [--seed-demo] [--closed]
                                                     run a Portal server (default 127.0.0.1:7420). --closed turns
                                                     self-service sign-up off (invite only); it wins over MINI_PORTAL_CLOSED.
                                                     A new portal prints a one-time setup code at start; the first
                                                     account (the operator) must enter it.
                                                     --federation lets orgs mail other orgs, here and on other portals
                                                     (MINI_PORTAL_FEDERATION=1); other portals need an https --public-url.
                                                     --federation-insecure-local also allows plain HTTP and local peers
                                                     (tests on one machine only).
  mini portal recover-account EMAIL [--data DIR]   issue a recovery code after identity verification (server console only)
  mini portal setup-code --rotate [--data DIR]       print a fresh setup code (run on the server; only while there is no operator)
  mini portal import-bundle DIR --trusted-key HEX --operator EMAIL [--data DIR]
                                                     put a signed catalog bundle (bundle.json, bundle.json.sig, packages/) into the
                                                     Public catalog of a portal with no route to the public one. Verified against the
                                                     trusted key first; nothing is imported unless it verifies. No network.
  mini portal federation-key --rotate [--data DIR]   start signing with a new federation key (the old one stays published);
                                                     restart the portal afterwards
  mini portal federation-key --revoke ID [--data DIR]
                                                     stop publishing key ID (one that may have leaked; a new key signs if
                                                     it was the signing key); restart the portal; peers drop it within an hour
  mini mcp [--name NAME] [--compact]                 MCP over stdio for an external agent (--compact: search and call instead of one tool per action)
  mini logs [--tail N] [--portal] | --path           print the last N lines (default 200, secrets removed) of Mini's log,
                                                     or the log folder. Logs: docs/dev/LOGS.md
  mini completions bash|zsh|fish                     print a completion script for your shell
  mini [--profile DIR] [--dev]                       open the desktop app (default)
  mini --app-window <appId> [--profile DIR]          open one app as an app of its own (starts Mini if needed)
  mini --version | --help
  mini --licenses                                   print Mini's licence, notice and third-party licences

Options: --profile DIR (default $MINI_HOME or the platform data dir)";

fn register_assets() {
    mini_host::register_bundled_assets(mini_host::BundledAssets {
        shell_len: || mini_assets::SHELL.len(),
        shell_get: |idx| {
            mini_assets::SHELL.get(idx).map(|f| mini_host::ShellFileRef {
                path: f.path,
                etag: f.etag,
                len: f.len,
                gzip: f.gzip,
                stored: f.stored,
                plain: &f.plain,
            })
        },
        shell_build_id: mini_assets::SHELL_BUILD_ID,
        local_package_ids: || mini_assets::LOCAL_PACKAGES.iter().map(|p| p.id).collect(),
        local_package: |id| mini_assets::local_package(id).map(|p| p.bytes()),
        local_catalog_gz: mini_assets::LOCAL_CATALOG_GZ,
        third_party_licenses_gz: mini_assets::THIRD_PARTY_LICENSES_GZ,
    });
}

fn main() {
    mini_host::linux_desktop::leave_appimage();
    register_assets();
    if let Err(e) = run() {
        // Also in the log file: opened from a dock or a menu, Mini has no terminal to say why it does not start.
        tracing::error!("Mini ended: {e:#}");
        eprintln!("mini: {e:#}");
        std::process::exit(1);
    }
}

/// stderr plus the rotating log file (`mini logs`, docs/dev/LOGS.md), both scrubbed.
fn init_logging(kind: mini_host::logfile::Kind) {
    // No panic payloads in logs, no core files (data protection, log hygiene). The hook logs through tracing, so
    // a panic lands in the file too.
    mini_host::hygiene::harden_process();
    let setup = mini_host::logfile::init(kind);
    let role = match kind {
        mini_host::logfile::Kind::Mini => "mini",
        mini_host::logfile::Kind::Portal => "portal",
    };
    tracing::info!(pid = std::process::id(), os = std::env::consts::OS, arch = std::env::consts::ARCH, "{role} {} starting, log folder {}", env!("CARGO_PKG_VERSION"), setup.dir.as_ref().map_or("(none)".into(), |d| d.display().to_string()));
}

fn runtime() -> Result<tokio::runtime::Runtime> {
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(4, 8);
    Ok(tokio::runtime::Builder::new_multi_thread().worker_threads(threads).enable_all().build()?)
}

fn portal_runtime() -> Result<tokio::runtime::Runtime> {
    let threads = std::env::var("MINI_PORTAL_WORKER_THREADS")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .filter(|&n| n >= 2)
        .unwrap_or_else(|| {
            std::thread::available_parallelism().map(|n| n.get()).unwrap_or(8).clamp(4, 64)
        });
    Ok(tokio::runtime::Builder::new_multi_thread().worker_threads(threads).enable_all().build()?)
}

fn run() -> Result<()> {
    let mut p = lexopt::Parser::from_env();
    let Some(first) = p.next()? else {
        // macOS: the program of an app bundle Fledge generated, started from Finder or the Dock (no arguments).
        if let Some(sidecar) = app_window_sidecar() {
            return app_window_from_sidecar(sidecar);
        }
        return desktop(None, false);
    };
    match first {
        Long("profile") => {
            let profile: PathBuf = p.value()?.into();
            match p.next()? {
                Some(Long("app-window")) => {
                    let app_id = p.value()?.string()?;
                    app_window(app_id, Some(profile))
                }
                next => desktop(Some(profile), matches!(next, Some(Long("dev")))),
            }
        }
        // Fledge: one Mini app as an app of its own, borrowing the running Mini (`mini --app-window <appId> [--profile DIR]`).
        // Branches off before anything that takes the profile.
        Long("app-window") => {
            let app_id = p.value()?.string()?;
            let profile = match p.next()? {
                Some(Long("profile")) => Some(p.value()?.into()),
                None => None,
                Some(other) => return Err(other.unexpected().into()),
            };
            app_window(app_id, profile)
        }
        Long("dev") => desktop(None, true),
        // The login entry (`mini [--profile DIR] --background`): the desktop reads the flag itself (mini_desktop::login).
        Long("background") => desktop(None, false),
        // A standalone app starting Mini's engine (`mini [--profile DIR] --for-own-apps`, Fledge): read by the desktop too.
        Long("for-own-apps") => desktop(None, false),
        Long("licenses") | Long("licences") => {
            match print_licenses(&mut std::io::stdout().lock()) {
                // `mini --licenses | head` closes the pipe early: not an error.
                Err(e) if e.downcast_ref::<std::io::Error>().is_some_and(|e| e.kind() == std::io::ErrorKind::BrokenPipe) => Ok(()),
                other => other,
            }
        }
        Long("version") | Short('V') => {
            println!("mini {}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
        Long("help") | Short('h') => {
            println!("{USAGE}");
            Ok(())
        }
        Value(cmd) => match cmd.string()?.as_str() {
            // The operating system started Mini for a clicked link (`Exec=mini %u`, `"mini.exe" "%1"`). The desktop
            // reads the link itself (mini_desktop::second_launch::link_argument); whatever follows it is not read.
            link if mini_host::links::is_link_argument(link) => desktop(None, false),
            "doctor" => doctor::run(p),
            "setup" => setup::run(p),
            "relay" => relay::run(p),
            "accounts" => accounts::run(p),
            "repl" => shortcuts::repl(p),
            "ask" => agentcmd::ask(p),
            "runs" => agentcmd::runs(p),
            "usage" => agentcmd::usage(p),
            "requests" => agentcmd::requests(p),
            "approve" => agentcmd::decide(p, true),
            "deny" => agentcmd::decide(p, false),
            "skills" => guides::run(p),
            name @ ("open" | "tabs" | "snapshot" | "click" | "text" | "chats" | "activity") => shortcuts::run(name, p),
            "serve" => serve(p),
            "call" => call(p),
            "export" => export(p),
            "backup" => datacmd::backup(p),
            "restore" => datacmd::restore(p),
            "app" => app(p),
            "skill" => skill(p),
            "portal" => portal(p),
            "mcp" => mcp(p),
            "logs" => logs(p),
            "completions" => completions::run(p),
            // Not for people: the detached terminal host a desktop Mini starts from itself (docs/ARCHITECTURE.md).
            name if name == mini_host::terminals_quit::PTY_HOST_SUBCOMMAND => pty_host(p),
            other => bail!("unknown command {other}\n\n{USAGE}"),
        },
        other => Err(other.unexpected().into()),
    }
}

/// `mini pty-host <folder>`: the process that keeps terminals running after Mini quits. No logging, no profile.
fn pty_host(mut p: lexopt::Parser) -> Result<()> {
    let dir: PathBuf = p.value()?.into();
    #[cfg(unix)]
    {
        mini_host::terminals_quit::run_pty_host(&dir)?;
        Ok(())
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
        bail!("the detached terminal host is not available on this platform")
    }
}

// ---------------------------------------------------------------- licences

/// `mini --licenses`: the same embedded files About > Licences shows (docs/LICENSING.md).
fn print_licenses(out: &mut impl Write) -> Result<()> {
    let v: Value = serde_json::from_str(&mini_host::THIRD_PARTY_JSON).context("embedded third-party-licenses.json is invalid")?;
    writeln!(out, "{}\n\n{}\n", mini_host::LICENSE_TEXT.trim_end(), mini_host::NOTICE_TEXT.trim_end())?;
    writeln!(out, "Third-party software ({} components)\n", v["components"].as_array().map_or(0, Vec::len))?;
    for c in v["components"].as_array().into_iter().flatten() {
        writeln!(out, "{} {}  [{}]", c["name"].as_str().unwrap_or("?"), c["version"].as_str().unwrap_or(""), c["declaredLicense"].as_str().unwrap_or("?"))?;
        for line in c["copyright"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            writeln!(out, "    {line}")?;
        }
    }
    writeln!(out, "\nLicence texts\n")?;
    if let Some(texts) = v["texts"].as_object() {
        for (id, t) in texts {
            writeln!(out, "---- {} ({id})\n{}\n", t["license"].as_str().unwrap_or(""), t["text"].as_str().unwrap_or("").trim_end())?;
        }
    }
    writeln!(out, "Not bundled (provided by the system)\n")?;
    for n in v["notBundled"].as_array().into_iter().flatten() {
        writeln!(out, "{} [{}] on {}: {}", n["name"].as_str().unwrap_or("?"), n["license"].as_str().unwrap_or("?"), n["where"].as_str().unwrap_or("?"), n["how"].as_str().unwrap_or(""))?;
    }
    writeln!(out, "\nChrome for Testing (Chromium engine pack): {}", CHROMIUM_NOTICE)?;
    Ok(())
}

/// Same wording as About > Licences > Engine packs (ui/shell/src/pages/settings/About.tsx).
const CHROMIUM_NOTICE: &str = "downloaded by you from Google, never shipped by Mini. It is Google software under Google's terms; its open-source notices open at chrome://credits in the engine.";

// ---------------------------------------------------------------- serve

fn serve(mut p: lexopt::Parser) -> Result<()> {
    let mut port: Option<u16> = None;
    let mut profile: Option<PathBuf> = None;
    let mut dev = false;
    while let Some(arg) = p.next()? {
        match arg {
            Long("port") => port = Some(p.value()?.parse()?),
            Long("profile") => profile = Some(p.value()?.into()),
            Long("dev") => dev = true,
            Long("help") => {
                println!("{USAGE}");
                return Ok(());
            }
            other => return Err(other.unexpected().into()),
        }
    }
    init_logging(mini_host::logfile::Kind::Mini);
    let profile = profile.unwrap_or_else(mini_host::default_profile_dir);
    runtime()?.block_on(async move {
        // Register before starting the host so signals received during startup stay pending until shutdown.
        let mut signals = StopSignals::listen()?;
        let worker: Arc<dyn mini_contract::WorkerExecutor> = Arc::new(mini_runtime::QuickJsExecutor::default());
        let mut builder = host_builder(&profile, worker).dev(dev).role("server");
        if let Some(port) = port {
            builder = builder.port(port);
        }
        let host = builder.build()?;
        let running = host.serve().await?;
        println!("Mini host running at {}  (profile {})", running.url(), profile.display());
        if dev {
            println!("dev mode: shell token at {}/api/v1/dev/shell-token", running.url());
        }
        let stop = running.shutdown.clone();
        let stopped = running.wait();
        tokio::pin!(stopped);
        tokio::select! {
            result = &mut stopped => return result,
            _ = signals.recv() => {}
        }
        tracing::info!("shutting down");
        stop.shutdown();
        tokio::select! {
            result = &mut stopped => result,
            why = forced_stop(&mut signals) => exit_without_waiting(why),
        }
    })
}

/// Default graceful stop timeout after the first SIGINT or SIGTERM.
/// Override with `MINI_PORTAL_SHUTDOWN_TIMEOUT_SECS` (clamped 5..=300) for rolling deploys with large WALs or many streams.
const DEFAULT_STOP_TIMEOUT_SECS: u64 = 15;

fn stop_timeout() -> std::time::Duration {
    let secs = std::env::var("MINI_PORTAL_SHUTDOWN_TIMEOUT_SECS")
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .map(|s| s.clamp(5, 300))
        .unwrap_or(DEFAULT_STOP_TIMEOUT_SECS);
    std::time::Duration::from_secs(secs)
}

/// SIGINT and SIGTERM (Ctrl-C where there are no Unix signals).
struct StopSignals {
    #[cfg(unix)]
    interrupt: tokio::signal::unix::Signal,
    #[cfg(unix)]
    terminate: tokio::signal::unix::Signal,
}

impl StopSignals {
    fn listen() -> Result<Self> {
        #[cfg(unix)]
        {
            use tokio::signal::unix::{signal, SignalKind};
            Ok(Self {
                interrupt: signal(SignalKind::interrupt()).context("listen for SIGINT")?,
                terminate: signal(SignalKind::terminate()).context("listen for SIGTERM")?,
            })
        }
        #[cfg(not(unix))]
        Ok(Self {})
    }

    /// The next stop signal.
    async fn recv(&mut self) {
        #[cfg(unix)]
        tokio::select! {
            _ = self.interrupt.recv() => {},
            _ = self.terminate.recv() => {},
        }
        #[cfg(not(unix))]
        let _ = tokio::signal::ctrl_c().await;
    }
}

/// Resolves when a graceful stop should be given up: [`stop_timeout()`] passed, or a second signal came.
async fn forced_stop(signals: &mut StopSignals) -> &'static str {
    tokio::select! {
        _ = tokio::time::sleep(stop_timeout()) => "shutdown did not finish in time",
        _ = signals.recv() => "second stop signal",
    }
}

/// Leave now, without waiting for whatever the graceful stop was still doing.
fn exit_without_waiting(why: &str) -> ! {
    tracing::warn!("{why}; exiting without waiting");
    eprintln!("mini: {why}; exiting without waiting");
    std::process::exit(1)
}

/// The standard host: built-in capabilities, QuickJS workers and the MCP endpoint at `/mcp`.
fn host_builder(profile: &std::path::Path, worker: Arc<dyn mini_contract::WorkerExecutor>) -> mini_host::HostBuilder {
    mini_host::HostBuilder::new(profile)
        .capabilities(mini_host::default_capabilities())
        .worker(worker)
        .detect_agents(true)
        .personal_portal(true)
        .routes_with(|gw, auth| mini_mcp::http_router(gw, auth))
}

// ---------------------------------------------------------------- desktop

#[cfg(feature = "desktop")]
fn desktop(profile: Option<PathBuf>, dev: bool) -> Result<()> {
    init_logging(mini_host::logfile::Kind::Mini);
    let profile = profile.unwrap_or_else(mini_host::default_profile_dir);
    let worker: Arc<dyn mini_contract::WorkerExecutor> = Arc::new(mini_runtime::QuickJsExecutor::default());
    let builder = host_builder(&profile, worker).dev(dev).role("desktop");
    mini_desktop::run(builder, mini_desktop::DesktopOptions { title: "Mini".into(), dev_tools: dev })
}

#[cfg(not(feature = "desktop"))]
fn desktop(_profile: Option<PathBuf>, _dev: bool) -> Result<()> {
    bail!("this build has no desktop window (built without the `desktop` feature); use `mini serve`\n\n{USAGE}")
}

/// Logging for a standalone app (Fledge's satellite): stderr only. It never opens Mini's log file, which belongs to
/// the Mini that owns the profile.
#[cfg(feature = "desktop")]
fn app_window_logging() {
    mini_host::hygiene::harden_process();
    use tracing_subscriber::EnvFilter;
    let filter = EnvFilter::try_from_env("MINI_LOG").or_else(|_| EnvFilter::try_from_default_env()).unwrap_or_else(|_| EnvFilter::new("warn"));
    let _ = tracing_subscriber::fmt().with_env_filter(filter).with_writer(std::io::stderr).with_target(false).try_init();
}

#[cfg(feature = "desktop")]
fn app_window(app_id: String, profile: Option<PathBuf>) -> Result<()> {
    app_window_logging();
    mini_desktop::satellite::run(&app_id, profile)
}

#[cfg(feature = "desktop")]
fn app_window_sidecar() -> Option<mini_desktop::satellite::Sidecar> {
    mini_desktop::satellite::Sidecar::next_to_exe()
}

#[cfg(feature = "desktop")]
fn app_window_from_sidecar(sidecar: mini_desktop::satellite::Sidecar) -> Result<()> {
    app_window_logging();
    mini_desktop::satellite::run_sidecar(sidecar)
}

#[cfg(not(feature = "desktop"))]
fn app_window(_app_id: String, _profile: Option<PathBuf>) -> Result<()> {
    bail!("this build has no desktop window (built without the `desktop` feature)\n\n{USAGE}")
}

#[cfg(not(feature = "desktop"))]
fn app_window_sidecar() -> Option<()> {
    None
}

#[cfg(not(feature = "desktop"))]
fn app_window_from_sidecar(_sidecar: ()) -> Result<()> {
    bail!("this build has no desktop window (built without the `desktop` feature)")
}

// ---------------------------------------------------------------- portal

fn portal(mut p: lexopt::Parser) -> Result<()> {
    let mut data: Option<PathBuf> = None;
    let mut listen: std::net::SocketAddr = "127.0.0.1:7420".parse().unwrap();
    let mut public_url: Option<String> = None;
    let mut seed_demo = false;
    let mut closed: Option<bool> = None;
    let mut setup_code = false;
    let mut recover_account: Option<String> = None;
    let mut fed_key = false;
    let mut rotate = false;
    let mut revoke: Option<String> = None;
    let mut import_bundle = false;
    let mut bundle_dir: Option<PathBuf> = None;
    let mut trusted_key: Option<String> = None;
    let mut operator: Option<String> = None;
    let mut federation: Option<bool> = None;
    let mut federation_insecure_local: Option<bool> = None;
    let mut exit_with_parent = false;
    while let Some(arg) = p.next()? {
        match arg {
            Value(v) if v == "setup-code" && !setup_code && !fed_key => setup_code = true,
            Value(v) if v == "federation-key" && !setup_code && !fed_key => fed_key = true,
            Value(v) if v == "import-bundle" && !setup_code && !fed_key && !import_bundle => import_bundle = true,
            Value(v) if import_bundle && bundle_dir.is_none() => bundle_dir = Some(v.into()),
            Value(v) if v == "recover-account" && !setup_code && !fed_key => recover_account = Some(p.value()?.string()?),
            Long("trusted-key") if import_bundle => trusted_key = Some(p.value()?.string()?),
            Long("operator") if import_bundle => operator = Some(p.value()?.string()?),
            Long("rotate") if setup_code || fed_key => rotate = true,
            Long("revoke") if fed_key => revoke = Some(p.value()?.string()?),
            Long("federation") => federation = Some(true),
            Long("federation-insecure-local") => federation_insecure_local = Some(true),
            Long("closed") => {
                closed = Some(match p.optional_value() {
                    None => true,
                    Some(v) => match v.string()?.as_str() {
                        "true" | "1" => true,
                        "false" | "0" => false,
                        other => bail!("--closed takes true or false, got {other}"),
                    },
                })
            }
            Long("data") => data = Some(p.value()?.into()),
            Long("listen") => {
                let v = p.value()?.string()?;
                listen = v.parse().with_context(|| format!("--listen expects HOST:PORT, got {v}"))?;
            }
            Long("public-url") => public_url = Some(p.value()?.string()?),
            Long("seed-demo") => seed_demo = true,
            Long("exit-with-parent") => exit_with_parent = true,
            Long("help") => {
                println!("{USAGE}");
                return Ok(());
            }
            other => return Err(other.unexpected().into()),
        }
    }
    init_logging(mini_host::logfile::Kind::Portal);
    let data = data.unwrap_or_else(|| mini_host::default_profile_dir().join("portal"));
    if let Some(email) = recover_account {
        if !std::io::stdin().is_terminal() || !std::io::stdout().is_terminal() { bail!("Recovery requires an interactive server console."); }
        eprint!("Confirm you independently verified the identity of {email}. Type VERIFIED: ");
        std::io::stderr().flush()?;
        let mut answer = String::new();
        std::io::stdin().read_line(&mut answer)?;
        if answer.trim() != "VERIFIED" { bail!("Recovery cancelled; no code issued."); }
        let code = mini_portal::issue_recovery_code(&data, &email)?;
        println!("One-time recovery code: {code}\nExpires in 15 minutes. Share only with the verified account holder over a trusted private channel.");
        return Ok(());
    }
    if fed_key {
        if let Some(id) = revoke {
            match mini_portal::revoke_federation_key(&data, &id)? {
                Some(new) => println!("Key {id} revoked; the portal signs with the new key {new}. Restart the portal; peers stop accepting {id} within an hour."),
                None => println!("Key {id} revoked. Restart the portal; peers stop accepting it within an hour."),
            }
            return Ok(());
        }
        if !rotate {
            bail!("run `mini portal federation-key --rotate` to start signing with a new key, or `--revoke <id>` to stop publishing one");
        }
        let id = mini_portal::rotate_federation_key(&data)?;
        println!("New federation key {id} in {}. Restart the portal to sign with it; the old key stays published.", data.display());
        return Ok(());
    }
    if import_bundle {
        let dir = bundle_dir.context("usage: mini portal import-bundle DIR --trusted-key HEX --operator EMAIL")?;
        let key = trusted_key.context("--trusted-key is required: the hex Ed25519 public key you trust for this catalog")?;
        let email = operator.context("--operator is required: the portal operator's email")?;
        let r = mini_portal::catalog_bundle::import::import_bundle_dir(&data, &dir, &key, &email)?;
        println!("{}: {}", serde_json::to_value(r.outcome)?.as_str().unwrap_or("unknown"), r.reason);
        if !r.accepted() {
            std::process::exit(2);
        }
        return Ok(());
    }
    if setup_code {
        if !rotate {
            bail!("the setup code is stored hashed and cannot be shown again; run `mini portal setup-code --rotate` to make a new one");
        }
        // Local only: this opens the portal's database directly. The code goes to stdout once and nowhere else.
        let code = mini_portal::rotate_setup_code(&data)?;
        println!("{}", mini_portal::setup_code::banner(&code, None));
        return Ok(());
    }
    // The apps bundled with this binary seed the demo catalog, so a fresh portal has real packages.
    let seed_packages: Vec<Vec<u8>> = if seed_demo {
        mini_assets::LOCAL_PACKAGES.iter().map(|p| p.bytes()).collect()
    } else {
        Vec::new()
    };
    portal_runtime()?.block_on(async move {
        let running = mini_portal::serve(mini_portal::PortalConfig {
            data_dir: data.clone(),
            listen,
            public_url,
            seed_demo,
            closed,
            seed_packages,
            federation,
            federation_insecure_local,
            shared_bots: None,
        })
        .await?;
        println!("Mini portal running at {}  (data {})", running.url(), data.display());
        let url = running.url().to_string();
        // Listen only once the portal is up: a signal during startup still ends the process at once.
        let mut signals = StopSignals::listen()?;
        // The host that started this portal holds the other end of stdin; it closes when that host exits, however it exits.
        let (parent_gone_tx, parent_gone) = tokio::sync::oneshot::channel::<()>();
        if exit_with_parent {
            // A plain thread, so a read that never returns cannot hold up the runtime's shutdown.
            std::thread::spawn(move || {
                let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink());
                let _ = parent_gone_tx.send(());
            });
        } else {
            std::mem::forget(parent_gone_tx);
        }
        tokio::select! {
            _ = signals.recv() => {}
            _ = parent_gone => tracing::info!("the host that started the portal at {url} exited"),
        }
        tracing::info!("shutting down portal at {url}");
        tokio::select! {
            _ = running.shutdown() => Ok(()),
            why = forced_stop(&mut signals) => exit_without_waiting(why),
        }
    })
}

// ---------------------------------------------------------------- logs

/// `mini logs [--tail N] [--portal]` / `mini logs --path`. Reads the files directly (no running host needed); the
/// lines are scrubbed again on the way out, so a file written by an older Mini is safe to paste.
fn logs(mut p: lexopt::Parser) -> Result<()> {
    let mut n = 200usize;
    let mut path_only = false;
    let mut kind = mini_host::logfile::Kind::Mini;
    while let Some(arg) = p.next()? {
        match arg {
            Long("tail") | Short('n') => n = p.value()?.parse().context("--tail takes a number of lines")?,
            Long("path") => path_only = true,
            Long("portal") => kind = mini_host::logfile::Kind::Portal,
            Long("help") => {
                println!("{USAGE}");
                return Ok(());
            }
            other => return Err(other.unexpected().into()),
        }
    }
    let dir = mini_host::logfile::log_dir();
    let mut out = std::io::stdout().lock();
    let res = if path_only {
        writeln!(out, "{}", dir.display())
    } else {
        let lines = mini_host::logfile::tail(&dir, kind, n);
        if lines.is_empty() {
            eprintln!("mini: no {}.log in {} yet. Start Mini once, or set MINI_LOG_DIR.", kind.stem(), dir.display());
        }
        lines.iter().try_for_each(|l| writeln!(out, "{l}"))
    };
    match res {
        // `mini logs | head` closes the pipe early: not an error.
        Err(e) if e.kind() == std::io::ErrorKind::BrokenPipe => Ok(()),
        other => other.map_err(Into::into),
    }
}

// ---------------------------------------------------------------- mcp

/// What `mini mcp` was asked for.
#[derive(Debug, PartialEq)]
struct McpArgs {
    name: String,
    profile: Option<PathBuf>,
    compact: bool,
}

/// Read the `mini mcp` flags. `None` means `--help` was printed.
fn parse_mcp_args(mut p: lexopt::Parser) -> Result<Option<McpArgs>> {
    let mut args = McpArgs { name: String::from("MCP agent"), profile: None, compact: false };
    while let Some(arg) = p.next()? {
        match arg {
            Long("name") => args.name = p.value()?.string()?,
            Long("profile") => args.profile = Some(p.value()?.into()),
            Long("compact") => args.compact = true,
            Long("help") => {
                println!("{USAGE}");
                return Ok(None);
            }
            other => return Err(other.unexpected().into()),
        }
    }
    Ok(Some(args))
}

fn mcp(p: lexopt::Parser) -> Result<()> {
    let Some(McpArgs { name, profile, compact }) = parse_mcp_args(p)? else {
        return Ok(());
    };
    // stdout carries the MCP protocol: logs must go to stderr only.
    use tracing_subscriber::EnvFilter;
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("warn"));
    let _ = tracing_subscriber::fmt().with_env_filter(filter).with_writer(std::io::stderr).with_target(false).try_init();
    let profile = profile.unwrap_or_else(mini_host::default_profile_dir);
    let rt = runtime()?;
    let result = rt.block_on(mini_mcp::run_mcp_command(&profile, &name, compact));
    // Stdio has drained. A blocking host request may still be in flight after the client closes stdin.
    rt.shutdown_timeout(Duration::from_secs(1));
    result
}

// ---------------------------------------------------------------- HTTP client helpers

struct Client {
    base: String,
    token: String,
    as_agent: Option<String>,
    agent: ureq::Agent,
}

impl Client {
    fn from_profile(profile: Option<PathBuf>) -> Result<Client> {
        let profile = profile.unwrap_or_else(mini_host::default_profile_dir);
        let rt = mini_host::read_runtime(&profile)?;
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(15 * 60)))
            // this computer, with the person's own token: never through a proxy the environment names
            .proxy(None)
            .build()
            .into();
        Ok(Client { base: format!("http://127.0.0.1:{}", rt.port), token: rt.cli_token, as_agent: None, agent })
    }

    fn send(&self, method: &str, path: &str, body: Option<&Value>) -> Result<(u16, Value)> {
        let url = format!("{}{path}", self.base);
        let auth = format!("Bearer {}", self.token);
        let res = match method {
            "GET" => {
                let mut r = self.agent.get(&url).header("Authorization", &auth);
                if let Some(a) = &self.as_agent {
                    r = r.header("x-mini-as-agent", a);
                }
                r.call()
            }
            _ => {
                let mut r = self.agent.post(&url).header("Authorization", &auth).header("Content-Type", "application/json");
                if std::env::var_os("MINI_RUN_BY_AGENT").is_some() {
                    r = r.header("x-mini-run-by-agent", "1");
                }
                if let Some(a) = &self.as_agent {
                    r = r.header("x-mini-as-agent", a);
                }
                r.send(serde_json::to_vec(body.unwrap_or(&json!({})))?)
            }
        };
        let mut resp = res.map_err(|e| anyhow!("cannot reach the Mini host at {} ({e}); is `mini serve` running?", self.base))?;
        let status = resp.status().as_u16();
        // A backup of a big profile is more than ureq's 10 MB default for a response body.
        let text = resp.body_mut().with_config().limit(1024 * 1024 * 1024).read_to_string().unwrap_or_default();
        Ok((status, serde_json::from_str(&text).unwrap_or(Value::String(text))))
    }
}

fn error_text(v: &Value) -> String {
    let e = &v["error"];
    match (e["code"].as_str(), e["message"].as_str()) {
        (Some(c), Some(m)) => format!("{m} ({c})"),
        _ => v.to_string(),
    }
}

fn print_json(v: &Value) {
    println!("{}", serde_json::to_string_pretty(v).unwrap_or_else(|_| v.to_string()));
}

// ---------------------------------------------------------------- call

fn call(mut p: lexopt::Parser) -> Result<()> {
    let mut action: Option<String> = None;
    let mut input: Option<String> = None;
    let mut profile = None;
    let mut as_agent = None;
    let mut wait = true;
    let mut key: Option<String> = None;
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(p.value()?.into()),
            Long("as-agent") => as_agent = Some(agentcmd::agent_name(&mut p)?),
            Long("no-wait") => wait = false,
            Long("key") => key = Some(p.value()?.string()?),
            Value(v) if action.is_none() => action = Some(v.string()?),
            Value(v) if input.is_none() => input = Some(v.string()?),
            other => return Err(other.unexpected().into()),
        }
    }
    let action = action.ok_or_else(|| anyhow!("missing <action>\n\n{USAGE}"))?;
    let input: Value = match input.as_deref() {
        None => json!({}),
        Some("-") => serde_json::from_reader(std::io::stdin()).context("stdin is not valid JSON")?,
        Some(s) => serde_json::from_str(s).context("input is not valid JSON")?,
    };
    let mut client = Client::from_profile(profile)?;
    client.as_agent = as_agent;
    let mut body = json!({ "action": action, "input": input, "waitMs": if wait { 10 * 60 * 1000 } else { 0 } });
    if let Some(key) = key {
        body["idempotencyKey"] = json!(key);
    }
    if wait {
        // Private content (messages, history, terminal output) is only released after an approval in the Mini window.
        eprintln!("(if Mini asks for approval, decide in the Mini window)");
    }
    let (status, r) = client.send("POST", "/api/v1/actions/invoke", Some(&body))?;
    match (status, r["status"].as_str()) {
        (200, Some("ok")) => {
            print_json(&r["output"]);
            Ok(())
        }
        (_, Some("pending")) => {
            eprintln!("waiting for approval: request {}", r["request"].as_str().unwrap_or("?"));
            std::process::exit(2);
        }
        (_, Some("denied")) => match already_ran(&r) {
            // The earlier call with this key did the work, so the repeat has nothing left to do.
            Some((line, true)) => {
                eprintln!("{line}");
                Ok(())
            }
            Some((line, false)) => bail!("{line}"),
            None => bail!("{}", error_text(&r)),
        },
        _ => bail!("{}", error_text(&r)),
    }
}

/// A denied `mini call --key` whose key already ran: the line to print, and whether that earlier call succeeded.
/// `None` for every other denial, including a key whose call is still running or whose outcome is not known.
fn already_ran(r: &Value) -> Option<(String, bool)> {
    let detail = &r["error"]["detail"];
    if detail["reason"] != "already_ran" {
        return None;
    }
    let invocation = r["invocation"].as_str().unwrap_or("?");
    Some(if detail["outcome"] == "error" {
        let code = detail["errorCode"].as_str().map(|c| format!(", {c}")).unwrap_or_default();
        (format!("already ran and failed (invocation {invocation}{code}); not run again. Use a new --key to try again."), false)
    } else {
        (format!("already ran (invocation {invocation}); not run again"), true)
    })
}

// ---------------------------------------------------------------- export

/// `mini export --out FILE`: the person's own data, decrypted by the running host. The host raises an approval
/// request (via = cli) and waits; this process never opens the database or holds a key.
fn export(mut p: lexopt::Parser) -> Result<()> {
    let mut out: Option<PathBuf> = None;
    let mut profile = None;
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(p.value()?.into()),
            Long("out") | Short('o') => out = Some(p.value()?.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    let out = out.ok_or_else(|| anyhow!("missing --out FILE\n\n{USAGE}"))?;
    let client = Client::from_profile(profile)?;
    eprintln!("Waiting for your approval in the Mini window...");
    let (status, r) = client.send("POST", "/api/v1/data/export", Some(&json!({ "waitMs": 10 * 60 * 1000 })))?;
    match status {
        200 => {
            datacmd::write_private(&out, &serde_json::to_vec_pretty(&r)?, true)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&out, std::fs::Permissions::from_mode(0o600));
            }
            eprintln!("Saved {}. It is not encrypted: keep it as private as the data in it.", out.display());
            Ok(())
        }
        202 => {
            eprintln!("waiting for approval: request {}", r["request"].as_str().unwrap_or("?"));
            std::process::exit(2);
        }
        _ => bail!("{}", error_text(&r)),
    }
}

// ---------------------------------------------------------------- app

fn app(mut p: lexopt::Parser) -> Result<()> {
    let sub = match p.next()? {
        Some(Value(v)) => v.string()?,
        _ => bail!("usage: mini app install <file.minipkg> [--scope user|workspace|project] | new <name> | check [<folder>] | test [<folder>] | try [<folder>] | call [<folder>] <action> | schema | pack <folder> | sign <file.minipkg> --key FILE | publish <file.minipkg> --scope SCOPE | dev [<folder>]"),
    };
    match sub.as_str() {
        "install" => app_install(p),
        "new" => app_new(p),
        "check" => app_check(p),
        "schema" => app_schema(p),
        "pack" => app_pack(p),
        "dev" => app_dev(p),
        "test" => apptest::run(p),
        "try" => apptry::run_try(p),
        "call" => apptry::run_call(p),
        "sign" => appsign::run(p),
        "publish" => apppublish::run(p),
        other => bail!("unknown app command `{other}`\n\n{USAGE}"),
    }
}

/// The agent skill for building apps, written into the binary so `mini skill install` needs no checkout.
const APP_SKILL: &str = include_str!("../../../developer/skills/mini-app/SKILL.md");

/// Write the skill to `<dir>/.claude/skills/mini-app/SKILL.md`. An existing different file is kept unless `force`.
fn install_skill(dir: &std::path::Path, force: bool) -> Result<PathBuf> {
    let target = dir.join(".claude/skills/mini-app/SKILL.md");
    if let Ok(existing) = std::fs::read_to_string(&target) {
        if existing == APP_SKILL {
            return Ok(target);
        }
        if !force {
            bail!("{} already exists and differs. Use --force to replace it.", target.display());
        }
    }
    std::fs::create_dir_all(target.parent().expect("the target has a folder"))
        .and_then(|()| std::fs::write(&target, APP_SKILL))
        .with_context(|| format!("cannot write {}", target.display()))?;
    Ok(target)
}

fn skill(mut p: lexopt::Parser) -> Result<()> {
    match p.next()? {
        Some(Value(v)) if v.to_str() == Some("install") => {}
        _ => bail!("usage: mini skill install [DIR] [--force]"),
    }
    let mut dir: Option<PathBuf> = None;
    let mut force = false;
    while let Some(arg) = p.next()? {
        match arg {
            Long("force") => force = true,
            Value(v) if dir.is_none() => dir = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    let target = install_skill(&dir.unwrap_or_else(|| PathBuf::from(".")), force)?;
    println!("Wrote {}. An agent that reads skills from this folder can now build Mini apps with `mini app`.", target.display());
    Ok(())
}

/// The install review sends the publisher as a string; older hosts sent `{id, name}`.
fn publisher_name(p: &Value) -> &str {
    p.as_str().or_else(|| p["name"].as_str()).filter(|s| !s.is_empty()).unwrap_or("an unknown publisher")
}

fn app_install(mut p: lexopt::Parser) -> Result<()> {
    let mut file: Option<PathBuf> = None;
    let mut scope = "user".to_string();
    let mut expected = None;
    let mut profile = None;
    let mut yes = false;
    while let Some(arg) = p.next()? {
        match arg {
            Long("scope") => scope = p.value()?.string()?,
            Long("sha256") => expected = Some(p.value()?.string()?),
            Long("profile") => profile = Some(p.value()?.into()),
            Long("yes") | Short('y') => yes = true,
            Value(v) if file.is_none() => file = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    if !matches!(scope.as_str(), "user" | "workspace" | "project") {
        bail!("--scope must be user, workspace or project");
    }
    if expected.as_ref().is_some_and(|s| s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit())) {
        bail!("--sha256 needs a 64-digit hex checksum");
    }
    let file = file.ok_or_else(|| anyhow!("missing <file.minipkg>"))?;
    let file = std::fs::canonicalize(&file).with_context(|| format!("cannot open {}", file.display()))?;
    let client = Client::from_profile(profile)?;
    let (status, r) = client.send(
        "POST",
        "/api/v1/apps/install",
        Some(&json!({ "source": { "kind": "file", "path": file, "sha256": expected }, "scope": { "kind": scope } })),
    )?;
    if status != 200 {
        bail!("{}", error_text(&r));
    }
    let app = if r["status"] == "review" {
        let review = &r["review"];
        println!("{} {} by {} asks for:", review["name"].as_str().unwrap_or("?"), review["version"].as_str().unwrap_or(""), publisher_name(&review["publisher"]));
        let mut asked = Vec::new();
        for c in review["capabilities"].as_array().into_iter().flatten() {
            if c["autoGranted"] == true {
                continue;
            }
            let reason = c["reason"].as_str().filter(|r| !r.is_empty()).map(|r| format!(" — {r}")).unwrap_or_default();
            println!("  • {}{reason}", c["label"].as_str().unwrap_or(c["id"].as_str().unwrap_or("?")));
            asked.push(c["id"].clone());
        }
        let less: Vec<&str> = review["asksLess"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        if !less.is_empty() {
            println!("Your agent may run these without asking you first, which the version you have does not allow: {}", less.join(", "));
        }
        if !yes {
            if !std::io::stdin().is_terminal() {
                bail!("this app needs permissions; run again with --yes, or install it from the Mini window");
            }
            print!("Allow and install? [y/N] ");
            std::io::stdout().flush()?;
            let mut line = String::new();
            std::io::stdin().lock().read_line(&mut line)?;
            if !matches!(line.trim(), "y" | "Y" | "yes") {
                println!("Not installed.");
                return Ok(());
            }
        }
        let (status, r) = client.send("POST", "/api/v1/apps/install/confirm", Some(&json!({ "reviewId": review["id"], "grants": asked })))?;
        if status != 200 {
            bail!("{}", error_text(&r));
        }
        r["app"].clone()
    } else {
        r["app"].clone()
    };
    println!("Installed {} {} ({})", app["name"].as_str().unwrap_or("?"), app["version"].as_str().unwrap_or(""), app["scope"]["kind"].as_str().unwrap_or(""));
    Ok(())
}

fn app_new(mut p: lexopt::Parser) -> Result<()> {
    let mut spec = appdev::NewApp::default();
    let mut dir = PathBuf::from(".");
    let mut named = false;
    while let Some(arg) = p.next()? {
        match arg {
            Long("id") => spec.id = Some(p.value()?.string()?),
            Long("title") => spec.title = Some(p.value()?.string()?),
            Long("publisher") => spec.publisher = Some(p.value()?.string()?),
            Long("dir") => dir = p.value()?.into(),
            Long("kind") => {
                let k = p.value()?.string()?;
                spec.kind = Some(mini_contract::AppKind::parse(&k).ok_or_else(|| anyhow!("--kind \"{k}\" must be one of app, plugin, service, pack, extension."))?);
            }
            Long("for") => spec.host = Some(p.value()?.string()?),
            Long("point") => spec.point = Some(p.value()?.string()?),
            Long("surfaces") => spec.surfaces.extend(p.value()?.string()?.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty())),
            Long("pack-type") => spec.pack_type = Some(p.value()?.string()?),
            Long("script") => spec.script = true,
            Long("stack") => spec.stack = Some(p.value()?.string()?),
            Long("start") => spec.start = Some(p.value()?.string()?),
            Long("sdk") => spec.sdk = Some(p.value()?.into()),
            Value(v) if !named => {
                spec.name = v.string()?;
                named = true;
            }
            other => return Err(other.unexpected().into()),
        }
    }
    if !named {
        bail!("missing <name>\n\nusage: mini app new <name> [--kind app|plugin|service|pack|extension] [--start list] [--for HOST-APP-ID] [--surfaces widget,status] [--script] [--id ID] [--title T] [--publisher ID:NAME] [--dir DIR] [--sdk DIR]");
    }
    let kind = spec.kind.unwrap_or(mini_contract::AppKind::App);
    let (target, files) = appdev::scaffold(&spec, &dir)?;
    let next = match kind {
        _ if spec.script => "Next: edit worker.js, then `mini app check <folder>` and `mini app pack <folder>`. There is nothing to install or build.",
        _ if spec.sdk.is_some() => "Next, in that folder: `npm install`, `npm test`, `npm run build`, `mini app check .`, then `mini app pack dist` and `mini app install <file>`.",
        mini_contract::AppKind::Pack | mini_contract::AppKind::Extension => "Next: `mini app check <folder>`, build it (`pnpm build` inside a Mini checkout) and `mini app pack <folder holding manifest.json>`.",
        _ => "Next: `mini app check <folder>`, build it, then `mini app pack <folder holding manifest.json>` and `mini app install <file>`.",
    };
    println!("Created {} {}:\n  {}\n\n{next}", kind, target.display(), files.join("\n  "));
    Ok(())
}

/// `mini app check`: exit status 0 when the package would install, 1 when it would not (the same errors, word for word).
fn app_check(mut p: lexopt::Parser) -> Result<()> {
    let mut path: Option<PathBuf> = None;
    let mut json_out = false;
    while let Some(arg) = p.next()? {
        match arg {
            Long("json") => json_out = true,
            Value(v) if path.is_none() => path = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    let path = path.unwrap_or_else(|| PathBuf::from("."));
    let r = appdev::check(&path)?;
    if json_out {
        println!("{}", serde_json::to_string_pretty(&r.to_json())?);
    } else {
        print_check(&r);
    }
    std::io::stdout().flush()?;
    if !r.ok() {
        std::process::exit(1);
    }
    Ok(())
}

/// What a check found, as lines for a person: `mini app check`, and the first half of `mini app test`.
fn print_check(r: &appdev::CheckReport) {
    for (_, message) in &r.errors {
        println!("error: {message}");
    }
    for w in &r.warnings {
        println!("warning: {w}");
    }
    if r.ok() {
        println!("ok: {} {} is a valid {} ({}).", r.id.as_deref().unwrap_or("?"), r.version.as_deref().unwrap_or("?"), r.kind.map_or("app".into(), |k| k.to_string()), r.mode);
    } else {
        println!("{} error{}: this package would not install.", r.errors.len(), if r.errors.len() == 1 { "" } else { "s" });
    }
    for n in &r.notes {
        println!("note: {n}");
    }
}

/// `mini app schema`: write the JSON Schema of `manifest.json` so editors can validate and complete it.
fn app_schema(mut p: lexopt::Parser) -> Result<()> {
    let mut out = PathBuf::from("manifest.schema.json");
    while let Some(arg) = p.next()? {
        match arg {
            Long("out") | Short('o') => out = p.value()?.into(),
            other => return Err(other.unexpected().into()),
        }
    }
    let text = appdev::schema_text();
    if out.as_os_str() == "-" {
        print!("{text}");
    } else {
        std::fs::write(&out, text).with_context(|| format!("cannot write {}", out.display()))?;
        println!("Wrote {}. Point your editor at it, for example in VS Code settings: \"json.schemas\": [{{ \"fileMatch\": [\"manifest.json\"], \"url\": \"./{}\" }}]", out.display(), out.display());
    }
    Ok(())
}

/// `mini app dev`: link the folder into the running developer host and link it again after every settled save.
/// `--json` prints one JSON object per line so an editor or a coding agent can follow along. `--build <command>` also runs the
/// author's build (for example `pnpm build --watch`) in the folder and reports what it prints.
fn app_dev(mut p: lexopt::Parser) -> Result<()> {
    let mut folder: Option<PathBuf> = None;
    let mut profile = None;
    let mut json_out = false;
    let mut build: Option<String> = None;
    let mut git = None;
    let mut reference = None;
    let mut patch = None;
    let mut key = None;
    while let Some(arg) = p.next()? {
        match arg {
            Long("json") => json_out = true,
            Long("build") => build = Some(p.value()?.string()?),
            Long("git") => git = Some(p.value()?.string()?),
            Long("ref") => reference = Some(p.value()?.string()?),
            Long("patch") => patch = Some(PathBuf::from(p.value()?)),
            Long("dev-key") => key = Some(PathBuf::from(p.value()?)),
            Long("profile") => profile = Some(p.value()?.into()),
            Value(v) if folder.is_none() => folder = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    let patch = appdev_source::Patch::load(patch, key)?;
    if let Some(url) = git {
        appdev_source::clone_into(&url, reference.as_deref(), folder.as_deref().context("give --git a new destination folder")?)?;
    } else if reference.is_some() {
        bail!("--ref requires --git");
    }
    let folder = folder.unwrap_or_else(|| PathBuf::from("."));
    let folder = std::fs::canonicalize(&folder).with_context(|| format!("cannot open {}", folder.display()))?;
    let client = Client::from_profile(profile)?;
    let link = |root: &std::path::Path| -> Result<()> {
        let (status, r) = match &patch {
            Some(patch) => patch.send(root, &client)?,
            None => client.send("POST", "/api/v1/dev/link", Some(&json!({ "path": root })))?,
        };
        if status != 200 {
            bail!("{}", error_text(&r));
        }
        Ok(())
    };
    // A failed write means whoever was reading the output has gone (Rust ignores SIGPIPE), so the watch ends.
    let emit = Arc::new(move |event: &appdev_watch::Event| {
        let line = if json_out { event.to_json().to_string() } else { event.text() };
        let mut out = std::io::stdout().lock();
        writeln!(out, "{line}").and_then(|()| out.flush()).is_ok()
    });
    // The build runs in a process group of its own, so a Ctrl+C aimed at Mini does not reach it: stop its tree on the signal. The
    // signals are listened for before the build starts, or one that comes right after would end Mini and leave the build running.
    let on_signal = build.is_some().then(stop_on_signal);
    // Held until the watch ends: dropping it stops the build command.
    let running = build.map(|command| appdev_build::Build::start(&folder, &command, Arc::clone(&emit))).transpose()?;
    if let (Some(on_signal), Some(build)) = (on_signal, &running) {
        let _ = on_signal.send(build.stopper());
    }
    appdev_watch::watch(&folder, Duration::from_millis(400), link, |event| emit(event), || false)
}

/// Stops the build's process tree and exits when Mini gets SIGINT or SIGTERM (Ctrl-C where there are no Unix signals). Returns
/// once the signals are listened for; the build to stop is sent when it has started, and a signal that came first waits for it.
fn stop_on_signal() -> std::sync::mpsc::Sender<appdev_build::Stopper> {
    let (build_tx, build_rx) = std::sync::mpsc::channel::<appdev_build::Stopper>();
    let (ready_tx, ready_rx) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        let Ok(runtime) = tokio::runtime::Builder::new_current_thread().enable_all().build() else {
            return;
        };
        runtime.block_on(async {
            let Ok(mut signals) = StopSignals::listen() else {
                return;
            };
            let _ = ready_tx.send(());
            signals.recv().await;
            if let Ok(build) = build_rx.recv() {
                build.stop();
            }
            std::process::exit(130);
        });
    });
    // An error means the thread could not listen; the build runs without it, as it did before.
    let _ = ready_rx.recv();
    build_tx
}

fn app_pack(mut p: lexopt::Parser) -> Result<()> {
    let mut dir: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    while let Some(arg) = p.next()? {
        match arg {
            Long("out") | Short('o') => out = Some(p.value()?.into()),
            Value(v) if dir.is_none() => dir = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    let dir = dir.ok_or_else(|| anyhow!("missing <built-folder>\n\nusage: mini app pack <built-folder> [--out FILE]"))?;
    let r = appdev::pack(&dir, out.as_deref())?;
    println!("{}@{}  {:.1} KB  sha256 {}\n-> {}", r.id, r.version, r.size as f64 / 1024.0, r.sha256, r.path.display());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const KINDS: &str = include_str!("../../../tools/templates/kinds.json");

    /// Every `--flag` the skill shows in a `mini ...` command or in prose (not other tools' flags, such as pnpm's).
    fn skill_flags() -> std::collections::BTreeSet<&'static str> {
        let flags = |text: &'static str| -> Vec<&'static str> {
            text.split(|c: char| !(c == '-' || c.is_ascii_alphanumeric()))
                .filter(|w| w.strip_prefix("--").is_some_and(|r| r.starts_with(|c: char| c.is_ascii_alphabetic())))
                .collect()
        };
        APP_SKILL
            .lines()
            .filter(|l| !l.contains("pnpm") && !l.contains("node tools/")) // other programs, with flags of their own
            .flat_map(flags)
            .collect()
    }

    /// Whole words of `text`: runs of letters, digits and dashes, so `--out` is not found inside `--out-dir`.
    fn tokens(text: &str) -> Vec<&str> {
        text.split(|c: char| !(c == '-' || c.is_ascii_alphanumeric())).filter(|t| !t.is_empty()).collect()
    }

    /// The `mini --help` entry for `mini <command...>`: its line and the continuation lines under it.
    fn usage_entry(command: &str) -> Option<String> {
        let lines: Vec<&str> = USAGE.lines().collect();
        let start = lines.iter().position(|l| {
            let l = l.trim_start();
            l.starts_with(command) && !l[command.len()..].starts_with(|c: char| c.is_ascii_alphanumeric())
                || l.strip_prefix("mini app ").zip(command.strip_prefix("mini app ")).is_some_and(|(have, want)| have.split_whitespace().next().is_some_and(|names| names.split('|').any(|n| n == want)))
        })?;
        let mut entry = vec![lines[start]];
        entry.extend(lines[start + 1..].iter().take_while(|l| !l.trim_start().starts_with("mini ") && l.starts_with(' ')));
        Some(entry.join("\n"))
    }

    #[test]
    fn app_skill_only_names_flags_and_subcommands_the_cli_has() {
        let usage_words = tokens(USAGE);
        for flag in skill_flags() {
            if flag == "--help" || flag == "--version" {
                continue;
            }
            assert!(usage_words.contains(&flag), "SKILL.md uses {flag}, which `mini --help` does not list");
        }
        for line in APP_SKILL.lines() {
            for code in line.split('`').skip(1).step_by(2).filter(|c| c.starts_with("mini app ")) {
                let words: Vec<&str> = code.split_whitespace().collect();
                let command = words[..3.min(words.len())].join(" ");
                let entry = usage_entry(&command).unwrap_or_else(|| panic!("SKILL.md runs `{command}`, which `mini --help` does not list"));
                let entry_words = tokens(&entry);
                for flag in words.iter().filter(|w| w.starts_with("--")) {
                    assert!(entry_words.contains(flag), "SKILL.md uses {flag} with `{command}`, but `mini --help` does not list it there");
                }
            }
        }
    }

    #[test]
    fn usage_entries_are_matched_by_whole_words() {
        assert!(usage_entry("mini app new").unwrap().contains("--kind"));
        assert!(usage_entry("mini app dev").is_some());
        assert!(usage_entry("mini app ne").is_none(), "a prefix of a subcommand is not a subcommand");
        assert!(!tokens("--out-dir").contains(&"--out"));
    }

    #[test]
    fn the_skill_can_be_installed_and_is_not_overwritten_by_surprise() {
        let dir = tempfile::tempdir().unwrap();
        let target = install_skill(dir.path(), false).unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), APP_SKILL);
        install_skill(dir.path(), false).unwrap();
        std::fs::write(&target, "my edits").unwrap();
        assert!(install_skill(dir.path(), false).unwrap_err().to_string().contains("--force"));
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "my edits");
        install_skill(dir.path(), true).unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), APP_SKILL);
    }

    #[test]
    fn mcp_flags_reach_the_server_settings() {
        let parse = |args: &[&str]| parse_mcp_args(lexopt::Parser::from_args(args.iter().copied())).unwrap().unwrap();
        assert_eq!(parse(&[]), McpArgs { name: "MCP agent".into(), profile: None, compact: false });
        assert_eq!(
            parse(&["--name", "Claude Code", "--compact"]),
            McpArgs { name: "Claude Code".into(), profile: None, compact: true }
        );
        assert!(parse_mcp_args(lexopt::Parser::from_args(["--nope"])).is_err());
    }

    #[test]
    fn app_skill_covers_every_kind_the_scaffold_knows() {
        let kinds: serde_json::Value = serde_json::from_str(KINDS).unwrap();
        for kind in kinds["kinds"].as_object().unwrap().keys() {
            assert!(
                APP_SKILL.contains(&format!("`{kind}`")),
                "SKILL.md does not describe the `{kind}` kind"
            );
        }
    }

    #[test]
    fn app_skill_keeps_the_install_review_with_the_person() {
        assert!(APP_SKILL.starts_with("---\nname: mini-app\ndescription: "));
        for line in APP_SKILL.lines().filter(|l| l.contains("--yes")) {
            assert!(
                line.to_lowercase().contains("never"),
                "SKILL.md must only mention --yes as something never to do: {line}"
            );
        }
        assert!(APP_SKILL.contains("--yes"));
    }

    #[test]
    fn a_repeated_key_reports_the_earlier_call() {
        let denied = |detail: Value| json!({ "status": "denied", "invocation": "inv_1", "error": { "code": "conflict", "message": "m", "detail": detail } });
        let (line, ok) = already_ran(&denied(json!({ "reason": "already_ran", "outcome": "ok" }))).unwrap();
        assert!(ok);
        assert_eq!(line, "already ran (invocation inv_1); not run again");
        let (line, ok) = already_ran(&denied(json!({ "reason": "already_ran", "outcome": "error", "errorCode": "upstream_error" }))).unwrap();
        assert!(!ok);
        assert!(line.contains("inv_1, upstream_error") && line.contains("new --key"), "{line}");
        for reason in ["in_progress", "outcome_unknown", "idempotency_key_reused"] {
            assert!(already_ran(&denied(json!({ "reason": reason }))).is_none(), "{reason}");
        }
        assert!(already_ran(&json!({ "status": "denied", "error": { "code": "denied_by_rule", "message": "m" } })).is_none());
    }

    #[test]
    fn licenses_print_licence_notice_components_and_texts() {
        register_assets();
        let mut out = Vec::new();
        print_licenses(&mut out).unwrap();
        let s = String::from_utf8(out).unwrap();
        assert!(s.contains("Apache License"));
        assert!(s.contains("Third-party software ("));
        assert!(s.contains("option-ext 0.2.0  [MPL-2.0]"));
        assert!(s.contains("Licence texts"));
        assert!(s.contains("Not bundled"));
        assert!(s.contains("chrome://credits"));
    }

    #[test]
    fn publisher_name_reads_a_string_or_an_object() {
        assert_eq!(publisher_name(&json!("Acme")), "Acme");
        assert_eq!(publisher_name(&json!({"id": "a", "name": "Acme"})), "Acme");
        assert_eq!(publisher_name(&Value::Null), "an unknown publisher");
    }
}
