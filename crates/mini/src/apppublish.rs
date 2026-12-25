//! `mini app publish <file.minipkg> --scope ...`: send a package to a portal's catalog.
//!
//! Two ways, the same portal route (`POST /packages`, the one Mini's Publish form ends at):
//! - through the running Mini (the default): Mini sends it with the portal account you are signed in to, so the command needs
//!   no secret. `--account ID` picks the account when the current workspace has none.
//! - straight to a portal (`--portal URL`), for a script or a build server: the sign-in token comes from `--token-file`,
//!   `--token-stdin` or `MINI_PORTAL_TOKEN`, never from an argument, and is never printed.
//!
//! `--list-only` asks for a version the portal already has to be listed in one more scope
//! (`POST /packages/{id}/versions/{v}/listings`); nothing is uploaded.
//!
//! The portal decides what happens next: a scope you may approve yourself lists the package at once, any other scope keeps it
//! pending until an approver accepts it. The command says which.
use anyhow::{anyhow, bail, Context as _, Result};
use lexopt::prelude::*;
use serde_json::{json, Value};
use std::io::BufRead as _;
use std::path::{Path, PathBuf};
use std::time::Duration;

const USAGE: &str = "usage: mini app publish <file.minipkg> --scope user|public|org:ID|workspace:ID|project:ID [--required] [--list-only]
                        [--portal URL --token-file FILE|--token-stdin] [--account ID] [--json] [--profile DIR]";
/// The variable a script can hold the portal sign-in token in.
pub const TOKEN_ENV: &str = "MINI_PORTAL_TOKEN";

/// Where a package is listed: the portal's scope kinds, with the id the kind needs.
#[derive(Debug, Clone, PartialEq)]
pub struct Scope {
    pub kind: &'static str,
    pub id: Option<String>,
}

impl Scope {
    /// `user`, `public`, `org:ID`, `workspace:ID` or `project:ID`.
    pub fn parse(s: &str) -> Result<Scope> {
        let (kind, id) = match s.split_once(':') {
            Some((k, id)) => (k, Some(id).filter(|i| !i.is_empty())),
            None => (s, None),
        };
        let kind = match kind {
            "user" | "personal" => "user",
            "public" => "public",
            "org" => "org",
            "workspace" => "workspace",
            "project" => "project",
            other => bail!("unknown scope `{other}`: use user, public, org:ID, workspace:ID or project:ID"),
        };
        match (kind, &id) {
            ("org" | "workspace" | "project", None) => bail!("--scope {kind} needs the id of the {}: {kind}:ID", Self::noun(kind)),
            ("public", Some(_)) => bail!("--scope public takes no id"),
            _ => {}
        }
        Ok(Scope { kind, id: id.map(str::to_string) })
    }

    fn noun(kind: &str) -> &'static str {
        match kind {
            "org" => "organisation",
            "workspace" => "workspace",
            "project" => "project",
            "public" => "public catalog",
            _ => "account",
        }
    }

    /// For a person: "your own account", "the public catalog", "organisation org_1".
    pub fn words(&self) -> String {
        match (self.kind, &self.id) {
            ("user", _) => "your own account".into(),
            ("public", _) => "the public catalog".into(),
            (kind, id) => format!("{} {}", Self::noun(kind), id.as_deref().unwrap_or("?")),
        }
    }
}

/// Whether the host of an address (what follows `http://`) is this computer: `localhost`, `127.x.x.x` or `[::1]`, with
/// or without a port. An address with a sign-in part (`user@host`) is never taken for one.
fn on_this_computer(rest: &str) -> bool {
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default().to_ascii_lowercase();
    if authority.contains('@') {
        return false;
    }
    let host = match authority.strip_prefix('[') {
        Some(v6) => match v6.split_once(']') {
            Some((host, port)) if port.is_empty() || port.strip_prefix(':').is_some_and(|p| p.chars().all(|c| c.is_ascii_digit())) => host,
            _ => return false,
        },
        None => match authority.rsplit_once(':') {
            Some((host, port)) if port.chars().all(|c| c.is_ascii_digit()) => host,
            Some(_) => return false,
            None => authority.as_str(),
        },
    };
    host == "localhost" || host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// The portal's API base for the address a person has: the server's own (`https://portal.example.com`) or one that
/// already ends in `/portal/v1`. The sign-in token goes with every request, so plain `http://` is taken only for a
/// portal on this computer (`http://127.0.0.1:7420`): anywhere else it would cross the network for anyone to read.
pub fn portal_api(url: &str) -> Result<String> {
    let url = url.trim().trim_end_matches('/');
    let scheme_end = url.find("://").map_or(0, |i| i + 3);
    let (scheme, rest) = url.split_at(scheme_end);
    match scheme.to_ascii_lowercase().as_str() {
        "https://" if !rest.is_empty() => {}
        "http://" if on_this_computer(rest) => {}
        "http://" => bail!(
            "--portal must start with https:// unless the portal runs on this computer. Over plain http your sign-in token could be read on the way, so nothing was sent."
        ),
        _ => bail!("--portal takes the portal's address, like https://portal.example.com"),
    }
    Ok(if url.ends_with("/portal/v1") { url.to_string() } else { format!("{url}/portal/v1") })
}

/// The body of `POST /packages`: the scope fields, then the package as `file`.
fn multipart(boundary: &str, scope: &Scope, availability: &str, file_name: &str, package: &[u8]) -> Vec<u8> {
    let mut body = Vec::with_capacity(package.len() + 1024);
    let mut field = |name: &str, value: &str| {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
    };
    field("scopeKind", scope.kind);
    if let Some(id) = &scope.id {
        field("scopeId", id);
    }
    field("availability", availability);
    body.extend_from_slice(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{file_name}\"\r\nContent-Type: application/zip\r\n\r\n").as_bytes(),
    );
    body.extend_from_slice(package);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

/// What the portal did with the listing, in a person's words, and whether the command succeeded.
pub fn outcome(response: &Value, what: &str, scope: &Scope) -> (bool, String) {
    let listing = if response["listing"].is_object() { &response["listing"] } else { response };
    let note = listing["note"].as_str().filter(|n| !n.is_empty()).map(|n| format!(" {n}")).unwrap_or_default();
    match listing["status"].as_str().unwrap_or_default() {
        "approved" => (true, format!("Published {what} to {}. It is in the catalog there now.", scope.words())),
        "pending" => (true, format!("Sent {what} for approval in {}. It appears in the catalog there once an approver accepts it.", scope.words())),
        "rejected" | "blocked" => (false, format!("An approver declined {what}.{note}")),
        _ => (false, format!("The portal did not confirm what happened to {what}. Look at your listings before you publish again.")),
    }
}

/// The token from a file or a line of standard input, without its line end.
fn read_token(file: Option<&Path>, stdin: bool) -> Result<String> {
    let text = match (file, stdin) {
        (Some(_), true) => bail!("give one of --token-file and --token-stdin"),
        (Some(f), false) => std::fs::read_to_string(f).with_context(|| format!("cannot read the token file {}", f.display()))?,
        (None, true) => {
            let mut line = String::new();
            std::io::stdin().lock().read_line(&mut line).context("cannot read the token from standard input")?;
            line
        }
        (None, false) => std::env::var(TOKEN_ENV).unwrap_or_default(),
    };
    let token = text.trim();
    if token.is_empty() || token.contains(|c: char| c.is_whitespace() || c.is_control()) {
        bail!("no portal sign-in token: give it with --token-file FILE, --token-stdin or the {TOKEN_ENV} variable");
    }
    Ok(token.to_string())
}

/// Send to the portal itself. The token only ever goes into the `Authorization` header.
fn send_to_portal(api: &str, token: &str, path: &str, body: Vec<u8>, content_type: &str) -> Result<(u16, Value)> {
    let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(5 * 60))).build().into();
    let url = format!("{api}/{path}");
    let mut resp = agent
        .post(&url)
        .header("Authorization", &format!("Bearer {token}"))
        .header("Content-Type", content_type)
        .send(&body[..])
        .map_err(|e| anyhow!("cannot reach the portal at {api} ({e})"))?;
    let status = resp.status().as_u16();
    let text = resp.body_mut().read_to_string().unwrap_or_default();
    Ok((status, serde_json::from_str(&text).unwrap_or(Value::String(text))))
}

pub fn run(mut p: lexopt::Parser) -> Result<()> {
    let mut file: Option<PathBuf> = None;
    let mut scope: Option<Scope> = None;
    let (mut required, mut list_only, mut json_out, mut token_stdin) = (false, false, false, false);
    let mut portal: Option<String> = None;
    let mut token_file: Option<PathBuf> = None;
    let mut account: Option<String> = None;
    let mut profile: Option<PathBuf> = None;
    while let Some(arg) = p.next()? {
        match arg {
            Long("scope") => scope = Some(Scope::parse(&p.value()?.string()?)?),
            Long("required") => required = true,
            Long("list-only") => list_only = true,
            Long("portal") => portal = Some(p.value()?.string()?),
            Long("token-file") => token_file = Some(p.value()?.into()),
            Long("token-stdin") => token_stdin = true,
            // A token on the command line would stay in the shell's history and show in the process list.
            Long("token") => bail!("a token is never given as an argument: use --token-file FILE, --token-stdin or the {TOKEN_ENV} variable"),
            Long("account") => account = Some(p.value()?.string()?),
            Long("profile") => profile = Some(p.value()?.into()),
            Long("json") => json_out = true,
            Value(v) if file.is_none() => file = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    let file = file.ok_or_else(|| anyhow!("missing <file.minipkg>\n\n{USAGE}"))?;
    // Publishing reaches other people, so where to is always said, never assumed.
    let scope = scope.ok_or_else(|| anyhow!("say where to publish with --scope: user (only you), org:ID, workspace:ID, project:ID or public\n\n{USAGE}"))?;
    let availability = if required { "required" } else { "available" };
    let bytes = std::fs::read(&file).with_context(|| format!("cannot read {}", file.display()))?;
    // The check an install does, before anything leaves this computer.
    let package = mini_host::apps::parse_package(bytes).map_err(|e| anyhow!("{} would not install: {}", file.display(), e.message))?;
    let (id, version) = (package.manifest.id.clone(), package.manifest.version.clone());
    let what = format!("{id} {version}");

    let (status, response) = match &portal {
        Some(url) => {
            if account.is_some() || profile.is_some() {
                bail!("--account and --profile are for publishing through Mini; with --portal the token says who you are");
            }
            let api = portal_api(url)?;
            let token = read_token(token_file.as_deref(), token_stdin)?;
            if list_only {
                let body = json!({ "scopeKind": scope.kind, "scopeId": scope.id, "availability": availability });
                send_to_portal(&api, &token, &format!("packages/{id}/versions/{version}/listings"), serde_json::to_vec(&body)?, "application/json")?
            } else {
                let boundary = format!("----mini{}", mini_contract::new_id("b"));
                let body = multipart(&boundary, &scope, availability, &format!("{id}-{version}.minipkg"), &package.bytes);
                send_to_portal(&api, &token, "packages", body, &format!("multipart/form-data; boundary={boundary}"))?
            }
        }
        None => {
            if token_file.is_some() || token_stdin {
                bail!("a token goes with --portal URL; without --portal the running Mini publishes with the account you are signed in to");
            }
            if list_only {
                bail!("--list-only needs --portal URL: the running Mini only sends new versions");
            }
            let path = std::path::absolute(&file).with_context(|| format!("cannot resolve {}", file.display()))?;
            let mut body = json!({ "path": path, "scope": { "kind": scope.kind, "id": scope.id }, "availability": availability });
            if let Some(a) = &account {
                body["account"] = json!(a);
            }
            crate::Client::from_profile(profile)?.send("POST", "/api/v1/packages/publish", Some(&body))?
        }
    };
    if !(200..300).contains(&status) {
        bail!("{what} was not published: {}", crate::error_text(&response));
    }
    let (ok, line) = outcome(&response, &what, &scope);
    if json_out {
        crate::print_json(&response);
    } else if ok {
        println!("{line}");
    }
    if !ok {
        bail!("{line}");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scopes_are_the_portals_kinds_with_the_id_each_needs() {
        assert_eq!(Scope::parse("user").unwrap(), Scope { kind: "user", id: None });
        assert_eq!(Scope::parse("personal").unwrap().kind, "user");
        assert_eq!(Scope::parse("public").unwrap(), Scope { kind: "public", id: None });
        assert_eq!(Scope::parse("org:org_1").unwrap(), Scope { kind: "org", id: Some("org_1".into()) });
        assert_eq!(Scope::parse("workspace:ws_1").unwrap().words(), "workspace ws_1");
        for bad in ["org", "workspace:", "project", "public:x", "team", ""] {
            assert!(Scope::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_portal_address_gets_its_api_path_once() {
        assert_eq!(portal_api("http://127.0.0.1:7420/").unwrap(), "http://127.0.0.1:7420/portal/v1");
        assert_eq!(portal_api("https://p.example.com/portal/v1").unwrap(), "https://p.example.com/portal/v1");
        assert!(portal_api("p.example.com").is_err());
    }

    /// The sign-in token rides on every request: over plain `http://` anyone between here and the portal reads it. Only a
    /// portal on this computer may be reached that way.
    #[test]
    fn a_portal_that_is_not_on_this_computer_must_be_https() {
        for ok in ["http://127.0.0.1:7420", "http://localhost:7420/", "http://LOCALHOST", "http://[::1]:7420/portal/v1", "http://127.8.9.1", "https://p.example.com", "HTTPS://p.example.com"] {
            assert!(portal_api(ok).is_ok(), "{ok}");
        }
        for bad in [
            "http://p.example.com",
            "http://192.168.1.10:7420",
            "HTTP://p.example.com/portal/v1",
            "http://localhost.example.com",
            "http://127.0.0.1.example.com",
            "http://127.0.0.1@p.example.com",
            "http://localhost:7420@p.example.com/",
            "http://[::1].example.com",
            "http://0.0.0.0:7420",
            "http://",
        ] {
            let e = portal_api(bad).unwrap_err().to_string();
            assert!(e.contains("https://"), "{bad}: {e}");
        }
    }

    #[test]
    fn the_outcome_says_whether_it_is_listed_or_waiting() {
        let scope = Scope::parse("org:org_1").unwrap();
        let (ok, line) = outcome(&json!({"listing": {"status": "approved"}}), "com.acme.a 1.0.0", &scope);
        assert!(ok && line.starts_with("Published com.acme.a 1.0.0 to organisation org_1."), "{line}");
        let (ok, line) = outcome(&json!({"listing": {"status": "pending"}}), "com.acme.a 1.0.0", &scope);
        assert!(ok && line.contains("for approval"), "{line}");
        let (ok, line) = outcome(&json!({"listing": {"status": "rejected", "note": "Too broad."}}), "x 1", &scope);
        assert!(!ok && line.ends_with("Too broad."), "{line}");
        assert!(!outcome(&json!({}), "x 1", &scope).0);
    }

    #[test]
    fn the_upload_carries_the_scope_fields_and_the_file() {
        let body = multipart("B", &Scope::parse("org:org_1").unwrap(), "required", "a-1.minipkg", b"PK\x03\x04zip");
        let text = String::from_utf8_lossy(&body);
        for part in ["name=\"scopeKind\"\r\n\r\norg\r\n", "name=\"scopeId\"\r\n\r\norg_1\r\n", "name=\"availability\"\r\n\r\nrequired\r\n", "name=\"file\"; filename=\"a-1.minipkg\"", "PK\x03\x04zip\r\n--B--\r\n"] {
            assert!(text.contains(part), "{part:?} is missing from {text:?}");
        }
        assert!(!String::from_utf8_lossy(&multipart("B", &Scope::parse("user").unwrap(), "available", "a", b"")).contains("scopeId"));
    }
}
