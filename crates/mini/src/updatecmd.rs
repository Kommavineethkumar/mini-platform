//! `mini update [--check]`: look for a newer Mini through the running host and say what it found, and where to
//! install it.
//!
//! Everything is the host's own update API (`/api/v1/app-update`), the one Settings > About uses. The command line
//! reads and asks for a check; it downloads and installs nothing. Replacing Mini and restarting it is answered in
//! Mini's own window (Settings > About > Install and restart): the host refuses a download or an install asked for with
//! the command line's token, because every local script and an agent's shell tool hold that token too.
use crate::{error_text, Client};
use anyhow::{bail, Result};
use lexopt::prelude::*;
use serde_json::Value;
use std::path::PathBuf;

const USAGE: &str = "Usage:
  mini update [--check] [--even-if-off] [--json] [--profile DIR]

Looks at the release page for a newer Mini and says what it found. It never downloads or installs: where Mini can
replace itself it says to open Settings > About in Mini and press Install and restart, and elsewhere how to update
this copy. --check prints only what was found.

If you turned off Check automatically in Settings > About, this command does not look at the release page either and
says so. --even-if-off looks once anyway. Mini must be running.";

fn text(v: &Value) -> Option<&str> {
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

/// What `mini update` (without `--check`) adds to the line for this status.
#[derive(Debug, PartialEq)]
pub enum Step {
    /// Nothing newer, or it is already in place: the line said it all.
    Done,
    /// A newer Mini that this copy cannot put in place itself: the line carries the host's sentence; add the release page.
    ByHand,
    /// A newer Mini that this copy can put in place: the person does that in Mini's window. The command line never does.
    InMini,
}

pub fn next_step(s: &Value) -> Step {
    if text(&s["available"]["version"]).is_none() || text(&s["install"]["installed"]).is_some() {
        return Step::Done;
    }
    // The same rule as the Install and restart button: only where the host says this copy can be replaced.
    if s["install"]["supported"] != true {
        return Step::ByHand;
    }
    Step::InMini
}

/// Where the person installs it: the buttons Settings > About shows for this stage (`downloadAction`, `installAction`
/// in the shell).
pub fn in_mini(s: &Value) -> &'static str {
    match text(&s["stage"]["state"]).unwrap_or("available") {
        "ready" => "To install it, open Settings > About in Mini and press Install and restart.",
        "downloading" => "When the download is done, open Settings > About in Mini and press Install and restart.",
        "failed" => "To install it, open Settings > About in Mini, press Try the download again, then Install and restart.",
        _ => "To install it, open Settings > About in Mini, press Download update, then Install and restart.",
    }
}

/// The check was not made because the person turned checking off, and the command did not say `--even-if-off`.
pub fn held_by_switch(s: &Value, even_if_off: bool) -> bool {
    !even_if_off && s["enabled"] == false && s["configured"] == true
}

pub const SWITCHED_OFF: &str = "Checking for updates is turned off in Settings > About, so Mini did not look at the release page. Run `mini update --even-if-off` to look once anyway.";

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
    let (mut check_only, mut even_if_off, mut json, mut profile) = (false, false, false, None::<PathBuf>);
    while let Some(arg) = p.next()? {
        match arg {
            Long("check") => check_only = true,
            Long("even-if-off") => even_if_off = true,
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
    let status = ask(&client, "POST", if even_if_off { "/api/v1/app-update/check?evenIfOff=true" } else { "/api/v1/app-update/check" })?;
    if json {
        crate::print_json(&status);
        return Ok(());
    }
    if held_by_switch(&status, even_if_off) {
        println!("{SWITCHED_OFF}");
        // What an earlier check found is still worth saying.
        if text(&status["available"]["version"]).is_none() {
            return Ok(());
        }
    }
    println!("{}", line(&status));
    if check_only {
        return Ok(());
    }
    match next_step(&status) {
        Step::Done => {}
        Step::ByHand => {
            if let Some(url) = text(&status["available"]["url"]) {
                println!("Release page: {url}");
            }
        }
        Step::InMini => println!("{}", in_mini(&status)),
    }
    Ok(())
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
    fn it_never_installs_and_says_where_the_person_does() {
        // Nothing newer, or already in place.
        assert_eq!(next_step(&json!({ "current": "1.2.0", "configured": true })), Step::Done);
        let mut done = status("ready", true, None);
        done["install"]["installed"] = json!("1.3.0");
        assert_eq!(next_step(&done), Step::Done);
        // A copy the host cannot replace: the host's sentence and the release page.
        for stage in ["available", "downloading", "ready", "failed"] {
            assert_eq!(next_step(&status(stage, false, Some("Update it the way it was installed."))), Step::ByHand, "{stage}");
        }
        // A copy it can replace: the person presses the button in Mini's window; the command names it and stops.
        for stage in ["available", "downloading", "ready", "failed"] {
            assert_eq!(next_step(&status(stage, true, None)), Step::InMini, "{stage}");
            assert!(in_mini(&status(stage, true, None)).contains("Settings > About in Mini"), "{stage}");
            assert!(in_mini(&status(stage, true, None)).ends_with("Install and restart."), "{stage}");
        }
        assert!(in_mini(&status("available", true, None)).contains("Download update"));
        assert!(in_mini(&status("failed", true, None)).contains("Try the download again"));
    }

    #[test]
    fn it_says_when_the_off_switch_held_the_check_back() {
        let off = json!({ "current": "1.2.0", "configured": true, "enabled": false });
        assert!(held_by_switch(&off, false));
        assert!(!held_by_switch(&off, true), "--even-if-off looked");
        assert!(!held_by_switch(&json!({ "current": "1.2.0", "configured": true, "enabled": true }), false));
        // An older host that does not say, or a build with no release page: nothing to add.
        assert!(!held_by_switch(&json!({ "current": "1.2.0", "configured": true }), false));
        assert!(!held_by_switch(&json!({ "current": "1.2.0", "configured": false, "enabled": false }), false));
        assert!(SWITCHED_OFF.contains("--even-if-off"));
    }

    #[test]
    fn the_command_has_no_way_to_download_or_install() {
        // The host refuses both from the command line; the command must not even try.
        let src = include_str!("updatecmd.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        assert!(!code.contains("app-update/download\"") && !code.contains("app-update/install\""));
    }
}
