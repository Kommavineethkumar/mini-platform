//! The quit prompt: "N terminals are still running. Keep them running?" Shown by `Finisher::finish` when the profile's
//! keep-terminals setting is `ask` and shells live in the detached host (`mini_host::terminals_quit`).
//!
//! Only an explicit "End them" ends the shells. A dismissed dialog, or a system with no way to show one, keeps them:
//! the person chose `ask` to have terminals outlive Mini, and nothing here destroys work without being told to.

use std::process::{Command, Stdio};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answer {
    Keep,
    End,
}

pub fn text(count: usize) -> String {
    let which = if count == 1 { "1 terminal is".to_string() } else { format!("{count} terminals are") };
    format!("{which} still running. Keep it running in the background after Mini quits?").replace("it running", if count == 1 { "it running" } else { "them running" })
}

/// macOS: what `osascript` printed for the clicked button.
fn parse_osascript(stdout: &str) -> Answer {
    if stdout.contains("button returned:End them") {
        Answer::End
    } else {
        Answer::Keep
    }
}

/// `zenity --question --extra-button "End them"`: the extra button prints its label on stdout (and exits 1). Closing the window or
/// pressing Esc also exits 1 but prints nothing, so only the printed label counts as "End them"; everything else keeps.
fn parse_zenity(stdout: &str) -> Answer {
    if stdout.trim() == "End them" {
        Answer::End
    } else {
        Answer::Keep
    }
}

pub fn ask(count: usize) -> Answer {
    let text = text(count);
    #[cfg(target_os = "macos")]
    {
        let script = format!(
            "display dialog \"{text}\" with title \"Mini\" buttons {{\"End them\", \"Keep running\"}} default button \"Keep running\""
        );
        return match Command::new("osascript").args(["-e", &script]).stdin(Stdio::null()).stderr(Stdio::null()).output() {
            Ok(out) => parse_osascript(&String::from_utf8_lossy(&out.stdout)),
            Err(_) => Answer::Keep,
        };
    }
    #[cfg(target_os = "linux")]
    {
        let out = Command::new("zenity")
            .args(["--question", "--title=Mini", &format!("--text={text}"), "--ok-label=Keep running", "--cancel-label=Keep running", "--extra-button=End them"])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output();
        return match out {
            Ok(out) => parse_zenity(&String::from_utf8_lossy(&out.stdout)),
            Err(_) => Answer::Keep,
        };
    }
    #[allow(unreachable_code)]
    {
        let _ = (text, parse_osascript, parse_zenity);
        Answer::Keep
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_question_counts_the_terminals() {
        assert_eq!(text(1), "1 terminal is still running. Keep it running in the background after Mini quits?");
        assert_eq!(text(3), "3 terminals are still running. Keep them running in the background after Mini quits?");
    }

    #[test]
    fn only_an_explicit_end_them_ends_the_shells() {
        assert_eq!(parse_osascript("button returned:End them\n"), Answer::End);
        assert_eq!(parse_osascript("button returned:Keep running\n"), Answer::Keep);
        assert_eq!(parse_osascript(""), Answer::Keep, "a dismissed dialog prints nothing");
        assert_eq!(parse_zenity("End them\n"), Answer::End);
        assert_eq!(parse_zenity(""), Answer::Keep, "Esc or a closed window exits 1 with no output");
        assert_eq!(parse_zenity("Keep running\n"), Answer::Keep);
    }
}
