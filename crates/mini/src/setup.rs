//! `mini setup <https address>`: makes the Mini on this server open in a browser. It saves the address, starts Relay
//! (now and whenever Mini starts), waits until the address answers, and prints the link that finishes the rest in a
//! browser: who signs in here. The steps are the ones `mini relay start --direct` and `mini relay pair` do one by one.
use crate::relay;
use anyhow::{anyhow, bail, Result};
use lexopt::prelude::*;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;

const USAGE: &str = "Usage:
  mini setup [<https-address>] [--no-wait] [--profile DIR]

Opens the Mini on this server in a browser. Give it the address people will type, such as
https://mini.example.com, which your own web server passes on to Mini. It waits until the
address answers, then prints a link where you choose who signs in. Run it again for a new
link; the address is remembered. --no-wait prints the link without checking the address.
The host must be running. Profile defaults to $MINI_HOME or the platform data directory.";

/// Words only the page a signed-out visitor gets from Mini has (`relay/pair.html`; a test holds the two together).
const PAGE_MARK: &str = "<title>Connect to Mini</title>";
/// How the gateway refuses a request that came under another name (`relay/gateway.rs`; the same test).
const WRONG_HOST: &str = "Relay Host header does not match its public hostname.";

#[derive(Debug, Default, PartialEq)]
struct Args {
    address: Option<String>,
    no_wait: bool,
    profile: Option<PathBuf>,
}

/// `None` means help was printed.
fn parse(mut p: lexopt::Parser) -> Result<Option<Args>> {
    let mut args = Args::default();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => args.profile = Some(p.value()?.into()),
            Long("no-wait") => args.no_wait = true,
            Long("help") | Short('h') => {
                println!("{USAGE}");
                return Ok(None);
            }
            Value(v) if args.address.is_none() => args.address = Some(address(&v.string()?)?),
            other => return Err(other.unexpected().into()),
        }
    }
    Ok(Some(args))
}

/// The address as people type it: `mini.example.com` is meant as https, and a slash at the end means nothing.
fn address(typed: &str) -> Result<String> {
    let typed = typed.trim();
    let rest = match typed.split_once("://") {
        None => typed,
        Some((scheme, rest)) if scheme.eq_ignore_ascii_case("https") => rest,
        Some(_) => bail!("the address must start with https://, because a password is typed there"),
    };
    let rest = rest.trim_end_matches('/');
    if rest.is_empty() || rest.contains(['/', '?', '#', '@', ' ']) {
        bail!("give the address only, such as https://mini.example.com, with nothing after it");
    }
    Ok(format!("https://{}", rest.to_ascii_lowercase()))
}

/// What came back from the public address.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Answer {
    Mini,
    /// Mini answered, but was told another name than the one people type.
    WrongHost,
    /// Something answered that is not Mini.
    Other(u16),
    Nothing,
}

fn read_answer(status: u16, body: &str) -> Answer {
    match status {
        200 if body.contains(PAGE_MARK) => Answer::Mini,
        403 if body.contains(WRONG_HOST) => Answer::WrongHost,
        other => Answer::Other(other),
    }
}

fn ask(url: &str) -> Answer {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(8)))
        .build()
        .into();
    let Ok(mut response) = agent.get(url).call() else {
        return Answer::Nothing;
    };
    let status = response.status().as_u16();
    // The page is about 25 KB; another site's page can be anything, so only its start is read.
    let body = response
        .body_mut()
        .with_config()
        .limit(256 * 1024)
        .read_to_string()
        .unwrap_or_default();
    read_answer(status, &body)
}

fn explain(answer: Answer, url: &str) -> String {
    match answer {
        Answer::Mini => format!("{url} opens this Mini."),
        Answer::WrongHost => format!("{url} reaches Mini under another name. Your web server must pass the Host header on unchanged; Caddy does, and nginx needs `proxy_set_header Host $host;`."),
        Answer::Other(status) => format!("Something else answers at {url} (HTTP {status}). Your web server does not pass it on to Mini yet."),
        Answer::Nothing => format!("Nothing answers at {url} yet, or its certificate is not one this server trusts."),
    }
}

/// What to put in the web server that holds the certificate. Caddy, because it gets the certificate by itself.
fn caddy(url: &str, port: u64) -> String {
    let host = url.strip_prefix("https://").unwrap_or(url);
    format!("    {host} {{\n        reverse_proxy 127.0.0.1:{port} {{\n            flush_interval -1\n        }}\n    }}\n")
}

pub fn run(p: lexopt::Parser) -> Result<()> {
    let Some(Args { address, no_wait, profile }) = parse(p)? else {
        return Ok(());
    };
    let profile = profile.unwrap_or_else(mini_host::default_profile_dir);
    let runtime = mini_host::read_runtime(&profile).map_err(|_| {
        anyhow!("Mini is not running here. Start it with `mini serve` or its service, as the same user and with the same MINI_HOME or --profile")
    })?;
    let mut config = relay::request(&runtime, "GET", "/api/v1/relay", None)?["config"].take();
    let url = match address {
        Some(url) => url,
        None if config["mode"] == "direct" => config["publicUrl"].as_str().unwrap_or_default().to_string(),
        None => String::new(),
    };
    if url.is_empty() {
        bail!("which address will people type? For example: mini setup https://mini.example.com");
    }
    relay::apply_direct(&mut config, &url, None, true)?;
    relay::request(&runtime, "PUT", "/api/v1/relay", Some(&config))?;
    let status = relay::request(&runtime, "POST", "/api/v1/relay/start", Some(&json!({})))?;
    let port = status["status"]["originPort"].as_u64().unwrap_or(17411);

    // A locked Mini signs nobody in, so waiting for the address first would only hide what is wrong.
    if relay::request(&runtime, "GET", "/api/v1/status", None)?["vaultUnlocked"] == false {
        bail!("Mini is locked, so nobody can sign in yet. Put its passphrase in the file that MINI_PASSPHRASE_FILE names, start Mini again, then run `mini setup` once more");
    }
    if !no_wait {
        wait_for(&url, port);
    }
    let accounts = relay::request(&runtime, "GET", "/api/v1/accounts", None)?;
    println!();
    if let Some(who) = signs_in(&accounts) {
        println!("Set up already. Open {url} and sign in as {who}.");
        return Ok(());
    }
    let link = relay::request(&runtime, "POST", "/api/v1/relay/pair", Some(&json!({"scope": "full"})))?;
    let link = link["url"]
        .as_str()
        .ok_or_else(|| anyhow!("the local Mini host returned no link"))?;
    println!("Open this link in a browser to finish. It works once, for 5 minutes, and opens this Mini to whoever has it:\n\n  {link}\n\nThere you choose who signs in here. For a new link, run `mini setup` again.");
    Ok(())
}

/// Says what stands between the address and Mini, once for each change, until the address opens this Mini.
fn wait_for(url: &str, port: u64) {
    let mut last = ask(url);
    if last != Answer::Mini {
        println!("Mini is ready on this server. Your web server has to pass {url} on to it.\nWith Caddy, add this and reload it (for nginx, see \"The Host header\" in docs/DISTRIBUTION.md):\n\n{}", caddy(url, port));
        println!("{}", explain(last, url));
        println!("Waiting for it. Press Ctrl-C to stop, and run `mini setup` again to go on.");
    }
    while last != Answer::Mini {
        std::thread::sleep(Duration::from_secs(3));
        let now = ask(url);
        if now != last {
            println!("{}", explain(now, url));
        }
        last = now;
    }
}

/// The email people sign in with, when one account is connected.
fn signs_in(accounts: &Value) -> Option<String> {
    let first = accounts.as_array()?.first()?;
    Some(
        first["user"]["email"]
            .as_str()
            .filter(|e| !e.is_empty())
            .unwrap_or("the connected account")
            .to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Result<Option<Args>> {
        parse(lexopt::Parser::from_args(list.iter().map(|a| a.to_string())))
    }

    #[test]
    fn the_address_is_taken_the_way_people_type_it() {
        for typed in [
            "mini.example.com",
            "https://mini.example.com",
            "HTTPS://Mini.Example.com/",
            " https://mini.example.com ",
        ] {
            assert_eq!(address(typed).unwrap(), "https://mini.example.com", "{typed}");
        }
        assert_eq!(address("mini.example.com:8443").unwrap(), "https://mini.example.com:8443");
        for bad in [
            "http://mini.example.com",
            "",
            "https://",
            "https://mini.example.com/app",
            "https://a@b",
            "mini.example.com?x=1",
            "ftp://x",
        ] {
            assert!(address(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_address_may_be_left_out_and_only_one_is_taken() {
        assert_eq!(args(&[]).unwrap().unwrap(), Args::default());
        let a = args(&["mini.example.com", "--no-wait", "--profile", "/tmp/p"]).unwrap().unwrap();
        assert_eq!((a.address.as_deref(), a.no_wait), (Some("https://mini.example.com"), true));
        assert!(args(&["a.example", "b.example"]).is_err());
        assert!(args(&["--direct"]).is_err());
    }

    #[test]
    fn an_answer_is_minis_only_when_it_is_minis_own_page() {
        assert_eq!(read_answer(200, &format!("<html>{PAGE_MARK}")), Answer::Mini);
        assert_eq!(read_answer(200, "<title>Welcome to nginx!</title>"), Answer::Other(200));
        assert_eq!(read_answer(403, WRONG_HOST), Answer::WrongHost);
        assert_eq!(read_answer(403, "Forbidden"), Answer::Other(403));
        assert_eq!(read_answer(502, ""), Answer::Other(502));
    }

    /// The words `setup` looks for are the ones the host serves.
    #[test]
    fn the_marks_are_the_hosts_own() {
        assert!(include_str!("../../mini-host/src/relay/pair.html").contains(PAGE_MARK));
        assert!(include_str!("../../mini-host/src/relay/gateway.rs").contains(WRONG_HOST));
    }

    #[test]
    fn the_web_server_block_carries_the_address_and_the_port() {
        assert_eq!(
            caddy("https://mini.example.com", 17411),
            "    mini.example.com {\n        reverse_proxy 127.0.0.1:17411 {\n            flush_interval -1\n        }\n    }\n"
        );
    }

    #[test]
    fn a_connected_account_means_there_is_nothing_left_to_choose() {
        assert_eq!(signs_in(&json!([])), None);
        assert_eq!(
            signs_in(&json!([{"id": "a", "user": {"email": "ana@example.com"}}])).as_deref(),
            Some("ana@example.com")
        );
        assert_eq!(
            signs_in(&json!([{"id": "a", "user": {}}])).as_deref(),
            Some("the connected account")
        );
    }
}
