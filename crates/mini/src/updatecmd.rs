//! `mini update [--check]`: look for a newer Mini through the running host, and install it where Mini can replace itself.
//!
//! Everything is the host's own update API (`/api/v1/app-update`), the one Settings > About uses: the command line checks,
//! downloads and installs nothing by itself. It installs only where About offers "Install and restart" (`install.supported`
//! in the status); elsewhere it prints the sentence About shows there.
use crate::{error_text, Client};
use anyhow::{bail, Result};
use lexopt::prelude::*;
use serde_json::Value;
use std::path::PathBuf;
use std::time::{Duration, Instant};

const USAGE: &str = "Usage:
  mini update [--check] [--json] [--profile DIR]

Looks at the release page for a newer Mini and says what it found. Without --check it also installs the newer Mini
where Mini can replace itself (the same copies that offer Install and restart in Settings > About), after checking the
download against the project's release key. Elsewhere it says how to update this copy. Mini must be running.";

/// How long a download may take before the command stops waiting (the download itself goes on in the host).
const DOWNLOAD_WAIT: Duration = Duration::from_secs(30 * 60);

fn text<'a>(v: &'a Value) -> Option<&'a str> {
    v.as_str().filter(|s| !s.is_empty())
}

/// What the update status says, in the words of the Updates row of Settings > About (`appUpdateLine` in the shell).
pub fn line(s: &Value) -> String {
    let current = text(&s["current"]).unwrap_or("?");
    let install = &s["install"];
    if let Some(version) = text(&s["available"]["version"]) {
        if let Some(installed) = text(&install["installed"]) {
            return format!("Mini {installed} is installed. Mini is restarting to use it. If it does not come back, open Mini again.");
        }
        let back = match (text(&install["rolledBack"]["failed"]), text(&install["rolledBack"]["kept"])) {
            (Some(failed), Some(kept)) if failed == version => format!(" Mini {failed} did not start properly last time, so Mini went back to {kept}."),
            _ => String::new(),
        };
        let state = text(&s["stage"]["state"]).unwrap_or("available");
        let supported = install["supported"] == true;
        let stage = match state {
            "downloading" => " Downloading it now.".to_string(),
            "ready" => format!(
                " It is downloaded and checked against Mini's release key.{}",
                if supported { " Install and restart puts it in place and keeps the Mini you have until the new one has started." } else { "" }
            ),
            "failed" => format!(" {}", text(&s["stage"]["error"]).unwrap_or("The download did not finish.")),
            _ => String::new(),
        };
        // What to do where Mini cannot replace itself: said before a download and once one is ready, not in the middle of one.
        let help = match text(&install["help"]) {
            Some(help) if !supported && matches!(state, "available" | "ready") => format!(" {help}"),
            _ => String::new(),
        };
        return format!("Mini {version} is available. You have {current}.{back}{stage}{help}");
    }
    if s["configured"] != true {
        return format!("You have Mini {current}. This build has no release page to check.");
    }
    match text(&s["error"]) {
        Some(error) if s["checkedAt"].is_null() => error.to_string(),
        Some(_) => format!("Mini {current} is the latest version. The last try did not reach the release page."),
        None => format!("Mini {current} is the latest version."),
    }
}

/// What `mini update` (without `--check`) does next for this status.
#[derive(Debug, PartialEq)]
pub enum Step {
    /// Nothing newer, or it is already in place: the line said it all.
    Done,
    /// A newer Mini that this copy cannot put in place itself: the line carries the host's sentence; add the release page.
    ByHand,
    /// Mini can replace itself and the download is not held yet (or failed): start it.
    Download,
    /// A download is on its way: wait for it.
    Wait,
    /// The checked download is held: install it.
    Install,
}

pub fn next_step(s: &Value) -> Step {
    if text(&s["available"]["version"]).is_none() || text(&s["install"]["installed"]).is_some() {
        return Step::Done;
    }
    // The same rule as the Install and restart button: only where the host says this copy can be replaced.
    if s["install"]["supported"] != true {
        return Step::ByHand;
    }
    match text(&s["stage"]["state"]).unwrap_or("available") {
        "ready" => Step::Install,
        "downloading" => Step::Wait,
        _ => Step::Download,
    }
}

fn ask(client: &Client, method: &str, path: &str) -> Result<Value> {
    let (status, body) = client.send(method, path, None)?;
    if status == 403 {
        bail!("this Mini is older than the command and does not let the command line ask about updates; use Settings > About");
    }
    if status != 200 {
        bail!("{}", error_text(&body));
    }
    Ok(body)
}

pub fn run(mut p: lexopt::Parser) -> Result<()> {
    let (mut check_only, mut json, mut profile) = (false, false, None::<PathBuf>);
    while let Some(arg) = p.next()? {
        match arg {
            Long("check") => check_only = true,
            Long("json") => json = true,
            Long("profile") => profile = Some(p.value()?.into()),
            Long("help") | Short('h') => {
                println!("{USAGE}");
                return Ok(());
            }
            other => return Err(other.unexpected().into()),
        }
    }
    let client = Client::from_profile(profile)?;
    let mut status = ask(&client, "POST", "/api/v1/app-update/check")?;
    let say = |s: &Value| {
        if json {
            crate::print_json(s);
        } else {
            println!("{}", line(s));
        }
    };
    if check_only {
        say(&status);
        return Ok(());
    }
    let started = Instant::now();
    let mut downloads = 0;
    loop {
        match next_step(&status) {
            Step::Done => {
                say(&status);
                return Ok(());
            }
            Step::ByHand => {
                say(&status);
                if let (false, Some(url)) = (json, text(&status["available"]["url"])) {
                    println!("Release page: {url}");
                }
                return Ok(());
            }
            Step::Download if downloads > 0 => {
                // It was started once and is not held: the status carries why. Never loop on a failing download.
                say(&status);
                bail!("the update was not installed");
            }
            Step::Download => {
                if !json {
                    println!("Mini {} is available. You have {}. Downloading it now.", text(&status["available"]["version"]).unwrap_or("?"), text(&status["current"]).unwrap_or("?"));
                }
                downloads += 1;
                status = ask(&client, "POST", "/api/v1/app-update/download")?;
            }
            Step::Wait => {
                if started.elapsed() > DOWNLOAD_WAIT {
                    say(&status);
                    bail!("the download is taking long; it goes on in Mini. Run `mini update` again later");
                }
                std::thread::sleep(Duration::from_secs(1));
                status = ask(&client, "GET", "/api/v1/app-update")?;
            }
            Step::Install => {
                status = ask(&client, "POST", "/api/v1/app-update/install")?;
                say(&status);
                if text(&status["install"]["installed"]).is_none() {
                    bail!("the update was not installed");
                }
                return Ok(());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn status(stage: &str, supported: bool, help: Option<&str>) -> Value {
        json!({
            "current": "1.2.0", "configured": true, "checkedAt": 5, "error": null,
            "available": { "version": "1.3.0", "url": "https://example.test/releases/v1.3.0" },
            "stage": { "state": stage, "error": null },
            "install": { "supported": supported, "help": help, "usesDownload": supported, "installed": null, "rolledBack": null },
        })
    }

    #[test]
    fn the_line_is_the_sentence_about_shows() {
        // The same strings as `appUpdateLine` in ui/shell/src/state/appUpdate.ts.
        assert_eq!(line(&json!({ "current": "1.2.0", "configured": false })), "You have Mini 1.2.0. This build has no release page to check.");
        assert_eq!(line(&json!({ "current": "1.2.0", "configured": true, "checkedAt": 5, "error": null })), "Mini 1.2.0 is the latest version.");
        let offline = "Mini could not reach the release page. It will try again later.";
        assert_eq!(line(&json!({ "current": "1.2.0", "configured": true, "checkedAt": null, "error": offline })), offline);
        assert_eq!(line(&json!({ "current": "1.2.0", "configured": true, "checkedAt": 5, "error": offline })), "Mini 1.2.0 is the latest version. The last try did not reach the release page.");
        assert_eq!(line(&status("available", true, None)), "Mini 1.3.0 is available. You have 1.2.0.");
        assert_eq!(line(&status("downloading", true, None)), "Mini 1.3.0 is available. You have 1.2.0. Downloading it now.");
        assert_eq!(
            line(&status("ready", true, None)),
            "Mini 1.3.0 is available. You have 1.2.0. It is downloaded and checked against Mini's release key. Install and restart puts it in place and keeps the Mini you have until the new one has started."
        );
        let mut failed = status("failed", true, None);
        failed["stage"]["error"] = json!("The download does not match the signed checksum.");
        assert_eq!(line(&failed), "Mini 1.3.0 is available. You have 1.2.0. The download does not match the signed checksum.");
        let mut done = status("ready", true, None);
        done["install"]["installed"] = json!("1.3.0");
        assert_eq!(line(&done), "Mini 1.3.0 is installed. Mini is restarting to use it. If it does not come back, open Mini again.");
        let mut back = status("available", true, None);
        back["install"]["rolledBack"] = json!({ "failed": "1.3.0", "kept": "1.2.0" });
        assert_eq!(line(&back), "Mini 1.3.0 is available. You have 1.2.0. Mini 1.3.0 did not start properly last time, so Mini went back to 1.2.0.");
    }

    #[test]
    fn where_mini_cannot_replace_itself_the_line_says_what_to_do_instead() {
        let help = "This Mini was installed by a package manager. Update it there.";
        assert_eq!(line(&status("available", false, Some(help))), format!("Mini 1.3.0 is available. You have 1.2.0. {help}"));
        // Not in the middle of a download.
        assert_eq!(line(&status("downloading", false, Some(help))), "Mini 1.3.0 is available. You have 1.2.0. Downloading it now.");
        assert_eq!(line(&status("ready", false, Some(help))), format!("Mini 1.3.0 is available. You have 1.2.0. It is downloaded and checked against Mini's release key. {help}"));
    }

    #[test]
    fn it_installs_only_where_install_and_restart_is_offered() {
        // Nothing newer, or already in place.
        assert_eq!(next_step(&json!({ "current": "1.2.0", "configured": true })), Step::Done);
        let mut done = status("ready", true, None);
        done["install"]["installed"] = json!("1.3.0");
        assert_eq!(next_step(&done), Step::Done);
        // A copy the host cannot replace is never downloaded to or installed over, whatever the stage says.
        for stage in ["available", "downloading", "ready", "failed"] {
            assert_eq!(next_step(&status(stage, false, Some("Update it the way it was installed."))), Step::ByHand, "{stage}");
        }
        assert_eq!(next_step(&status("available", true, None)), Step::Download);
        assert_eq!(next_step(&status("failed", true, None)), Step::Download);
        assert_eq!(next_step(&status("downloading", true, None)), Step::Wait);
        assert_eq!(next_step(&status("ready", true, None)), Step::Install);
    }
}
