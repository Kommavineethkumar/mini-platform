//! Connected-account management on the server, through the authenticated loopback API.
//! A browser session cannot connect or disconnect accounts, so this is how a server does it.
use crate::relay;
use anyhow::{anyhow, bail, Result};
use lexopt::prelude::*;
use serde_json::Value;
use std::path::PathBuf;

const USAGE: &str = "Usage:
  mini accounts list [--profile DIR]
  mini accounts disconnect <id> [--profile DIR]

list prints one line per connected account: ID, email, portal address and status.
disconnect removes an account and the apps installed from it; use list to find the ID.
The host must be running. Profile defaults to $MINI_HOME or the platform data directory.";

#[derive(Debug, PartialEq)]
enum Command {
    List,
    Disconnect(String),
}

/// `None` means help was printed.
fn parse(mut p: lexopt::Parser) -> Result<Option<(Command, Option<PathBuf>)>> {
    let mut profile = None::<PathBuf>;
    let (mut verb, mut id) = (None::<String>, None::<String>);
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(p.value()?.into()),
            Long("help") | Short('h') => {
                println!("{USAGE}");
                return Ok(None);
            }
            Value(v) if verb.is_none() => {
                let v = v.string()?;
                if !matches!(v.as_str(), "list" | "disconnect") {
                    bail!("unknown accounts command\n\n{USAGE}");
                }
                verb = Some(v);
            }
            Value(v) if verb.as_deref() == Some("disconnect") && id.is_none() => {
                id = Some(v.string()?)
            }
            other => return Err(other.unexpected().into()),
        }
    }
    let command = match verb.as_deref() {
        None => bail!("missing accounts command\n\n{USAGE}"),
        Some("list") => Command::List,
        Some("disconnect") => {
            let id = id.ok_or_else(|| {
                anyhow!("missing account <id>; use `mini accounts list` to find it\n\n{USAGE}")
            })?;
            // Account IDs are opaque identifiers, never paths.
            if id.is_empty()
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                bail!("invalid account ID; use an ID from `mini accounts list`");
            }
            Command::Disconnect(id)
        }
        Some(_) => unreachable!("the verb was checked while parsing"),
    };
    Ok(Some((command, profile)))
}

/// One line per account: ID, email, portal address, status. Fields are picked by name, so a token the host
/// might add to a row can never reach the output.
fn format_list(accounts: &Value) -> String {
    let rows = accounts.as_array().filter(|rows| !rows.is_empty());
    let Some(rows) = rows else {
        return "No account connected.\n".into();
    };
    let field = |value: &Value| {
        value
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("-")
            .to_string()
    };
    rows.iter()
        .map(|row| {
            format!(
                "{}  {}  {}  {}\n",
                field(&row["id"]),
                field(&row["user"]["email"]),
                field(&row["portalUrl"]),
                field(&row["status"])
            )
        })
        .collect()
}

pub fn run(p: lexopt::Parser) -> Result<()> {
    let Some((command, profile)) = parse(p)? else {
        return Ok(());
    };
    let profile = profile.unwrap_or_else(mini_host::default_profile_dir);
    let runtime = mini_host::read_runtime(&profile)
        .map_err(|_| anyhow!("cannot read the Mini host runtime; start Mini with the selected --profile or MINI_HOME"))?;
    match command {
        Command::List => {
            let (status, body) = relay::send(&runtime, "GET", "/api/v1/accounts", None)?;
            if status != 200 {
                bail!("{}", failure(status, "list accounts"));
            }
            let accounts: Value = serde_json::from_str(&body).map_err(|_| {
                anyhow!("the local Mini host returned an invalid accounts response")
            })?;
            print!("{}", format_list(&accounts));
        }
        Command::Disconnect(id) => {
            let (status, _) =
                relay::send(&runtime, "DELETE", &format!("/api/v1/accounts/{id}"), None)?;
            match status {
                200..=299 => println!("Disconnected {id}."),
                404 => bail!("no account with ID {id}; use `mini accounts list` to see the IDs"),
                _ => bail!("{}", failure(status, "disconnect the account")),
            }
        }
    }
    Ok(())
}

/// A host refusal without its body, which is not for printing here.
fn failure(status: u16, what: &str) -> String {
    let hint = match status {
        401 | 403 => "check the selected profile and restart Mini if its credentials are stale",
        _ => "check that Mini is running and healthy",
    };
    format!("could not {what} (HTTP {status}); {hint}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn parsed(list: &[&str]) -> Result<Option<(Command, Option<PathBuf>)>> {
        parse(lexopt::Parser::from_args(
            list.iter().map(|a| a.to_string()),
        ))
    }

    #[test]
    fn list_parses_with_and_without_a_profile() {
        assert_eq!(parsed(&["list"]).unwrap(), Some((Command::List, None)));
        assert_eq!(
            parsed(&["list", "--profile", "/tmp/p"]).unwrap(),
            Some((Command::List, Some(PathBuf::from("/tmp/p"))))
        );
    }

    #[test]
    fn disconnect_takes_one_id() {
        assert_eq!(
            parsed(&["disconnect", "acct_1"]).unwrap(),
            Some((Command::Disconnect("acct_1".into()), None))
        );
        assert!(parsed(&["disconnect", "acct_1", "acct_2"]).is_err());
    }

    #[test]
    fn disconnect_without_an_id_is_a_usage_error() {
        let err = parsed(&["disconnect"]).unwrap_err().to_string();
        assert!(err.contains("missing account <id>"), "{err}");
        assert!(err.contains("Usage:"), "{err}");
    }

    #[test]
    fn disconnect_refuses_ids_that_are_not_plain_identifiers() {
        for id in ["", "../x", "a/b", "a?b", "a b"] {
            assert!(parsed(&["disconnect", id]).is_err(), "{id:?}");
        }
    }

    #[test]
    fn an_unknown_verb_or_a_missing_one_is_a_usage_error() {
        let err = parsed(&["remove", "acct_1"]).unwrap_err().to_string();
        assert!(
            err.contains("unknown accounts command") && err.contains("Usage:"),
            "{err}"
        );
        let err = parsed(&[]).unwrap_err().to_string();
        assert!(
            err.contains("missing accounts command") && err.contains("Usage:"),
            "{err}"
        );
        assert!(parsed(&["list", "extra"]).is_err());
    }

    #[test]
    fn help_prints_and_returns_nothing() {
        assert_eq!(parsed(&["--help"]).unwrap(), None);
    }

    #[test]
    fn list_shows_id_email_portal_and_status_and_never_a_token() {
        let accounts = json!([{
            "id": "acct_1",
            "portalUrl": "https://portal.example.com",
            "user": {"id": "u1", "email": "ada@example.com", "name": "Ada", "token": "SECRET-USER-TOKEN"},
            "status": "online",
            "token": "SECRET-TOKEN",
            "accessToken": "SECRET-ACCESS",
            "createdAt": 1,
            "updatedAt": 2
        }]);
        let out = format_list(&accounts);
        assert_eq!(
            out,
            "acct_1  ada@example.com  https://portal.example.com  online\n"
        );
        assert!(!out.to_lowercase().contains("secret"), "{out}");
    }

    #[test]
    fn list_of_nothing_says_so() {
        assert_eq!(format_list(&json!([])), "No account connected.\n");
        assert_eq!(format_list(&json!(null)), "No account connected.\n");
    }

    #[test]
    fn list_survives_missing_fields() {
        assert_eq!(format_list(&json!([{"id": "acct_2"}])), "acct_2  -  -  -\n");
    }
}
