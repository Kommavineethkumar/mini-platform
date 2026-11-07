//! `mini` — role dispatcher. Owner: host-core (wave 1); the integrator wires desktop, portal and mcp.
//!
//! ```text
//! mini serve [--port N] [--profile DIR] [--dev]
//! mini call <action> [json-input] [--as-agent NAME] [--no-wait] [--profile DIR]
//! mini app install <file.minipkg> [--scope user|workspace] [--yes] [--profile DIR]
//! mini --version
//! ```

use anyhow::{anyhow, bail, Context as _, Result};
use lexopt::prelude::*;
use serde_json::{json, Value};
use std::io::{BufRead, IsTerminal, Write};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

const USAGE: &str = "Usage:
  mini serve [--port N] [--profile DIR] [--dev]       run the host headless on 127.0.0.1
  mini call <action> [json-input] [--as-agent NAME] [--no-wait]
                                                     invoke an action on the running host
  mini app install <file.minipkg> [--scope user|workspace] [--yes]
  mini portal | mcp                                  (not wired yet)
  mini --version

Options: --profile DIR (default $MINI_HOME or the platform data dir)";

fn main() {
    if let Err(e) = run() {
        eprintln!("mini: {e:#}");
        std::process::exit(1);
    }
}

fn init_logging() {
    use tracing_subscriber::EnvFilter;
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let _ = tracing_subscriber::fmt().with_env_filter(filter).with_target(false).try_init();
}

fn runtime() -> Result<tokio::runtime::Runtime> {
    Ok(tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?)
}

fn run() -> Result<()> {
    let mut p = lexopt::Parser::from_env();
    let Some(first) = p.next()? else {
        // Default role: desktop window.
        // todo(integrator): run mini-desktop (HostBuilder + window) when the `desktop` feature is on.
        bail!("the desktop app is not wired yet; use `mini serve`\n\n{USAGE}");
    };
    match first {
        Long("version") | Short('V') => {
            println!("mini {}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
        Long("help") | Short('h') => {
            println!("{USAGE}");
            Ok(())
        }
        Value(cmd) => match cmd.string()?.as_str() {
            "serve" => serve(p),
            "call" => call(p),
            "app" => app(p),
            // todo(integrator): `mini portal --data <dir> --listen … [--seed-demo]` → mini_portal::serve
            "portal" => bail!("`mini portal` is not wired into this build yet"),
            // todo(integrator): `mini mcp` → mini_mcp::run_mcp_command
            "mcp" => bail!("`mini mcp` is not wired into this build yet"),
            other => bail!("unknown command {other}\n\n{USAGE}"),
        },
        other => Err(other.unexpected().into()),
    }
}

// ---------------------------------------------------------------- serve

fn serve(mut p: lexopt::Parser) -> Result<()> {
    let mut port = mini_host::DEFAULT_PORT;
    let mut profile: Option<PathBuf> = None;
    let mut dev = false;
    while let Some(arg) = p.next()? {
        match arg {
            Long("port") => port = p.value()?.parse()?,
            Long("profile") => profile = Some(p.value()?.into()),
            Long("dev") => dev = true,
            Long("help") => {
                println!("{USAGE}");
                return Ok(());
            }
            other => return Err(other.unexpected().into()),
        }
    }
    init_logging();
    let profile = profile.unwrap_or_else(mini_host::default_profile_dir);
    runtime()?.block_on(async move {
        let worker: Arc<dyn mini_contract::WorkerExecutor> = Arc::new(mini_runtime::QuickJsExecutor::default());
        let host = mini_host::HostBuilder::new(&profile)
            .port(port)
            .dev(dev)
            .role("server")
            .capabilities(mini_host::default_capabilities())
            .worker(worker)
            .build()?;
        let running = host.serve().await?;
        println!("Mini host running at {}  (profile {})", running.url(), profile.display());
        if dev {
            println!("dev mode: shell token at {}/api/v1/dev/shell-token", running.url());
        }
        let stop = running.shutdown.clone();
        tokio::spawn(async move {
            let _ = tokio::signal::ctrl_c().await;
            tracing::info!("shutting down");
            stop.shutdown();
        });
        running.wait().await
    })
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
                if let Some(a) = &self.as_agent {
                    r = r.header("x-mini-as-agent", a);
                }
                r.send(serde_json::to_vec(body.unwrap_or(&json!({})))?)
            }
        };
        let mut resp = res.map_err(|e| anyhow!("cannot reach the Mini host at {} ({e}); is `mini serve` running?", self.base))?;
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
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
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(p.value()?.into()),
            Long("as-agent") => as_agent = Some(p.value()?.string()?),
            Long("no-wait") => wait = false,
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
    let agentic = as_agent.is_some();
    client.as_agent = as_agent;
    let body = json!({ "action": action, "input": input, "waitMs": if wait { 10 * 60 * 1000 } else { 0 } });
    if wait && agentic {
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
        _ => bail!("{}", error_text(&r)),
    }
}

// ---------------------------------------------------------------- app

fn app(mut p: lexopt::Parser) -> Result<()> {
    let sub = match p.next()? {
        Some(Value(v)) => v.string()?,
        _ => bail!("usage: mini app install <file.minipkg> [--scope user|workspace]"),
    };
    match sub.as_str() {
        "install" => app_install(p),
        // todo(integrator/sdk): new, dev, pack, publish
        other => bail!("`mini app {other}` is not available yet"),
    }
}

fn app_install(mut p: lexopt::Parser) -> Result<()> {
    let mut file: Option<PathBuf> = None;
    let mut scope = "user".to_string();
    let mut profile = None;
    let mut yes = false;
    while let Some(arg) = p.next()? {
        match arg {
            Long("scope") => scope = p.value()?.string()?,
            Long("profile") => profile = Some(p.value()?.into()),
            Long("yes") | Short('y') => yes = true,
            Value(v) if file.is_none() => file = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    if !matches!(scope.as_str(), "user" | "workspace" | "project") {
        bail!("--scope must be user, workspace or project");
    }
    let file = file.ok_or_else(|| anyhow!("missing <file.minipkg>"))?;
    let file = std::fs::canonicalize(&file).with_context(|| format!("cannot open {}", file.display()))?;
    let client = Client::from_profile(profile)?;
    let (status, r) = client.send(
        "POST",
        "/api/v1/apps/install",
        Some(&json!({ "source": { "kind": "file", "path": file }, "scope": { "kind": scope } })),
    )?;
    if status != 200 {
        bail!("{}", error_text(&r));
    }
    let app = if r["status"] == "review" {
        let review = &r["review"];
        println!("{} {} by {} asks for:", review["name"].as_str().unwrap_or("?"), review["version"].as_str().unwrap_or(""), review["publisher"]["name"].as_str().unwrap_or("?"));
        let mut asked = Vec::new();
        for c in review["capabilities"].as_array().into_iter().flatten() {
            if c["autoGranted"] == true {
                continue;
            }
            let reason = c["reason"].as_str().filter(|r| !r.is_empty()).map(|r| format!(" — {r}")).unwrap_or_default();
            println!("  • {}{reason}", c["label"].as_str().unwrap_or(c["id"].as_str().unwrap_or("?")));
            asked.push(c["id"].clone());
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
